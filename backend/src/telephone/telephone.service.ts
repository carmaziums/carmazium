import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { PrismaService } from '../prisma/prisma.service';
import {
  resolveDealerActor,
  hasDealerPermission,
} from '../dealers/dealer-access';
import { runMaziumTool } from '../ai/mazium-assistant-tools';
import {
  ACTIVE,
  AI_RESERVATION_MICROS,
  conservativeUsageMicros,
  hashPairing,
  MAX_OUTPUT_TOKENS,
  MAX_RESPONSES,
  MODEL,
  TELEPHONE_INSTRUCTIONS,
  TELEPHONE_TOOLS,
  validCallId,
  validateTool,
  verifyWebhook,
} from './telephone-policy';

type Connection = {
  providerId: string;
  pending: boolean;
  ending: boolean;
  socket: WebSocket;
  timer: NodeJS.Timeout;
  chain: Promise<void>;
  busy: boolean;
  toolIds: Set<string>;
  responseIds: Set<string>;
};
@Injectable()
export class TelephoneService implements OnModuleDestroy {
  private readonly connections = new Map<string, Connection>();
  private checking = false;
  private stopping = false;
  constructor(private readonly prisma: PrismaService) {}
  storageReady() {
    return process.env.TELEPHONE_STORAGE_ENABLED === 'true';
  }
  readiness() {
    const checks = {
      storage: this.storageReady(),
      liveAuthorised: process.env.TELEPHONE_LIVE_ENABLED === 'true',
      apiKey: !!process.env.TELEPHONE_OPENAI_API_KEY,
      webhookSecret: !!process.env.TELEPHONE_WEBHOOK_SECRET,
      gatewayTested: process.env.TELEPHONE_GATEWAY_TESTED === 'true',
      costsApproved: process.env.TELEPHONE_COSTS_APPROVED === 'true',
      privacyReviewed: process.env.TELEPHONE_PRIVACY_REVIEWED === 'true',
      endToEndTested: process.env.TELEPHONE_E2E_PASSED === 'true',
      transferDestination:
        /^\+[1-9]\d{7,14}$/.test(process.env.TELEPHONE_HUMAN_NUMBER || '') &&
        process.env.TELEPHONE_HUMAN_NUMBER !==
          process.env.TELEPHONE_PUBLIC_NUMBER &&
        !!process.env.TELEPHONE_PUBLIC_NUMBER,
      gatewayCostBound:
        /^\d+$/.test(process.env.TELEPHONE_GATEWAY_MAX_CALL_MICROS || '') &&
        Number(process.env.TELEPHONE_GATEWAY_MAX_CALL_MICROS) <= 100_000_000,
    };
    return {
      checks,
      ready: Object.values(checks).every(Boolean),
      model: MODEL,
      recording: false,
      transcriptStorage: false,
      retentionDays: 7,
      currency: 'USD',
      aiReservationMicros: AI_RESERVATION_MICROS,
    };
  }
  private reserve() {
    return (
      AI_RESERVATION_MICROS +
      Number(process.env.TELEPHONE_GATEWAY_MAX_CALL_MICROS || 0)
    );
  }
  private requireStorage() {
    if (!this.storageReady())
      throw new ServiceUnavailableException(
        'Telephone storage has not been enabled after migration verification',
      );
  }
  async dashboard() {
    const readiness = this.readiness();
    if (!this.storageReady())
      return {
        ...readiness,
        config: null,
        calls: [],
        budgets: [],
        tickets: [],
      };
    const [config, calls, budgets, tickets] = await Promise.all([
      this.prisma.telephoneConfig.findUnique({ where: { id: 'singleton' } }),
      this.prisma.telephoneCall.findMany({
        orderBy: { startedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          status: true,
          outcome: true,
          summary: true,
          estimatedAiMicros: true,
          reservedMicros: true,
          turns: true,
          startedAt: true,
          endedAt: true,
          verifiedUntil: true,
        },
      }),
      this.prisma.telephoneBudget.findMany({
        where: { day: { gte: new Date().toISOString().slice(0, 7) } },
        orderBy: { day: 'desc' },
      }),
      this.prisma.telephoneTicket.findMany({
        where: { status: 'OPEN' },
        take: 100,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { ...readiness, config, calls, budgets, tickets };
  }
  async configure(
    actorId: string,
    data: {
      enabled: boolean;
      maxDurationSeconds: number;
      maxConcurrentCalls: number;
      dailyBudgetMicros: number;
      monthlyBudgetMicros: number;
    },
  ) {
    this.requireStorage();
    if (
      data.enabled &&
      (!this.readiness().ready ||
        data.dailyBudgetMicros < this.reserve() ||
        data.monthlyBudgetMicros < data.dailyBudgetMicros)
    )
      throw new BadRequestException(
        'Activation checks or conservative budget reservation are incomplete',
      );
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(1042, 1)::text`;
      const config = await tx.telephoneConfig.upsert({
        where: { id: 'singleton' },
        create: { id: 'singleton', ...data },
        update: data,
      });
      await tx.telephoneAudit.create({
        data: { actorId, action: `CONFIG:${JSON.stringify(data)}` },
      });
      return config;
    });
    if (!data.enabled) await this.stopAll('ADMIN_SHUTDOWN');
    return result;
  }
  async shutdown(actorId: string) {
    this.requireStorage();
    // Set admission barrier first; active calls are then ended on every worker.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(1042, 1)::text`;
      await tx.telephoneConfig.update({
        where: { id: 'singleton' },
        data: { enabled: false },
      });
      await tx.telephoneAudit.create({
        data: { actorId, action: 'EMERGENCY_SHUTDOWN' },
      });
    });
    await this.stopAll('ADMIN_SHUTDOWN');
    return { disabled: true };
  }
  async incoming(raw: Buffer | undefined, headers: Record<string, unknown>) {
    if (
      !raw ||
      !verifyWebhook(raw, headers, process.env.TELEPHONE_WEBHOOK_SECRET || '')
    )
      throw new ForbiddenException('Invalid telephone webhook');
    let event: any;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid event');
    }
    if (event.type !== 'realtime.call.incoming') return { ignored: true };
    if (!validCallId(event.data?.call_id))
      throw new BadRequestException('Invalid call');
    const providerCallId = event.data.call_id as string;
    if (!this.readiness().ready || this.stopping) {
      await this.provider(providerCallId, 'reject', { status_code: 503 });
      return { accepted: false };
    }
    const admitted = await this.prisma.$transaction(async (tx) => {
      // Serialize admission AND configuration. Duplicate deliveries never accept twice.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(1042, 1)::text`;
      const existing = await tx.telephoneCall.findFirst({
        where: {
          OR: [
            { providerCallId },
            { webhookId: String(headers['webhook-id']) },
          ],
        },
      });
      if (existing) return { duplicate: true as const, call: existing };
      const config = await tx.telephoneConfig.findUnique({
        where: { id: 'singleton' },
      });
      if (!config?.enabled) return null;
      const now = new Date(),
        day = now.toISOString().slice(0, 10),
        month = day.slice(0, 7);
      const [active, daily, monthly] = await Promise.all([
        tx.telephoneCall.count({ where: { status: { in: ACTIVE } } }),
        tx.telephoneBudget.findUnique({ where: { day } }),
        tx.telephoneBudget.aggregate({
          where: { day: { gte: month, lt: `${month}-99` } },
          _sum: { reservedMicros: true },
        }),
      ]);
      const reserved = this.reserve();
      if (
        active >= config.maxConcurrentCalls ||
        (daily?.reservedMicros || 0) + reserved > config.dailyBudgetMicros ||
        (monthly._sum.reservedMicros || 0) + reserved >
          config.monthlyBudgetMicros
      )
        return null;
      await tx.telephoneBudget.upsert({
        where: { day },
        create: { day, reservedMicros: reserved },
        update: { reservedMicros: { increment: reserved } },
      });
      const call = await tx.telephoneCall.create({
        data: {
          providerCallId,
          webhookId: String(headers['webhook-id']),
          reservedMicros: reserved,
          deadlineAt: new Date(
            now.getTime() + config.maxDurationSeconds * 1000,
          ),
        },
      });
      return { duplicate: false as const, call };
    });
    if (!admitted) {
      await this.provider(providerCallId, 'reject', { status_code: 486 });
      return { accepted: false };
    }
    if (admitted.duplicate) return { duplicate: true };
    const call = admitted.call;
    try {
      await this.provider(providerCallId, 'accept', {
        type: 'realtime',
        model: MODEL,
        instructions: TELEPHONE_INSTRUCTIONS,
        max_output_tokens: MAX_OUTPUT_TOKENS,
        tools: TELEPHONE_TOOLS,
        tool_choice: 'auto',
        audio: {
          input: {
            turn_detection: {
              type: 'server_vad',
              create_response: false,
              interrupt_response: true,
            },
          },
          output: { voice: 'marin' },
        },
      });
      // If a shutdown raced acceptance, stop before opening a model response.
      const config = await this.prisma.telephoneConfig.findUnique({
        where: { id: 'singleton' },
      });
      if (!config?.enabled || this.stopping) {
        await this.end(call.id, 'ADMIN_SHUTDOWN');
        return { accepted: false };
      }
      await this.prisma.telephoneCall.update({
        where: { id: call.id },
        data: { status: 'ACTIVE' },
      });
      this.attach(call.id, providerCallId, call.deadlineAt);
      return { accepted: true };
    } catch {
      await this.end(call.id, 'PROVIDER_FAILURE');
      throw new ServiceUnavailableException('Telephone provider unavailable');
    }
  }
  async provider(
    callId: string,
    action: 'accept' | 'reject' | 'refer' | 'hangup',
    body?: object,
  ) {
    if (!validCallId(callId)) throw new Error('INVALID_CALL');
    const key = process.env.TELEPHONE_OPENAI_API_KEY;
    if (!key)
      throw new ServiceUnavailableException(
        'Telephone provider is not configured',
      );
    const response = await fetch(
      `https://api.openai.com/v1/realtime/calls/${encodeURIComponent(callId)}/${action}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok && !(action === 'hangup' && response.status === 404))
      throw new Error('TELEPHONE_PROVIDER_FAILURE');
  }
  private attach(id: string, providerId: string, deadline: Date) {
    const socket = new WebSocket(
      `wss://api.openai.com/v1/realtime?call_id=${encodeURIComponent(providerId)}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.TELEPHONE_OPENAI_API_KEY}`,
        },
        handshakeTimeout: 8000,
        maxPayload: 256_000,
      },
    );
    const timer = setTimeout(
      () => {
        void this.end(id, 'DURATION_LIMIT').catch(() => undefined);
      },
      Math.max(1, deadline.getTime() - Date.now()),
    );
    timer.unref();
    const state: Connection = {
      providerId,
      pending: false,
      ending: false,
      socket,
      timer,
      chain: Promise.resolve(),
      busy: false,
      toolIds: new Set(),
      responseIds: new Set(),
    };
    this.connections.set(id, state);
    const enqueue = (fn: () => Promise<void>) => {
      state.chain = state.chain.then(fn).catch(async () => {
        await this.end(id, 'CONTROL_FAILURE').catch(() => undefined);
      });
    };
    socket.on('open', () => enqueue(() => this.respond(id)));
    socket.on('message', (raw) =>
      enqueue(async () => {
        await this.handleEvent(id, JSON.parse(raw.toString()));
      }),
    );
    socket.on('error', () => enqueue(() => this.end(id, 'CONNECTION_FAILURE')));
    socket.on('close', () => enqueue(() => this.end(id, 'CALL_ENDED')));
  }
  private async respond(id: string) {
    const state = this.connections.get(id);
    if (!state || state.socket.readyState !== WebSocket.OPEN) return;
    if (state.busy) {
      state.pending = true;
      return;
    }
    const current = await this.prisma.telephoneCall.findUnique({
      where: { id },
    });
    if (current?.status === 'TRANSFER_REQUESTED') return;
    const config = await this.prisma.telephoneConfig.findUnique({
      where: { id: 'singleton' },
    });
    if (!config?.enabled || !this.readiness().ready)
      return this.end(id, 'ADMIN_SHUTDOWN');
    const changed = await this.prisma.telephoneCall.updateMany({
      where: {
        id,
        status: 'ACTIVE',
        turns: { lt: MAX_RESPONSES },
        deadlineAt: { gt: new Date() },
      },
      data: { turns: { increment: 1 } },
    });
    if (!changed.count) return this.end(id, 'RESPONSE_LIMIT');
    state.busy = true;
    state.pending = false;
    state.socket.send(
      JSON.stringify({
        type: 'response.create',
        response: { max_output_tokens: MAX_OUTPUT_TOKENS },
      }),
    );
  }
  private async handleEvent(id: string, event: any) {
    const state = this.connections.get(id);
    if (!state) return;
    if (event.type === 'input_audio_buffer.committed') {
      await this.respond(id);
      return;
    }
    if (event.type === 'error') {
      await this.end(id, 'MODEL_FAILURE');
      return;
    }
    if (event.type !== 'response.done') return;
    state.busy = false;
    if (
      typeof event.response?.id !== 'string' ||
      state.responseIds.has(event.response.id)
    )
      return;
    state.responseIds.add(event.response.id);
    if (event.response.usage) {
      const charge = conservativeUsageMicros(event.response.usage);
      const updated = await this.prisma.telephoneCall.update({
        where: { id },
        data: { estimatedAiMicros: { increment: charge } },
      });
      if (updated.estimatedAiMicros >= AI_RESERVATION_MICROS) {
        await this.end(id, 'COST_LIMIT');
        return;
      }
    }
    let ran = false;
    for (const item of event.response.output || []) {
      if (item.type !== 'function_call') continue;
      if (
        typeof item.call_id !== 'string' ||
        state.toolIds.has(item.call_id) ||
        state.toolIds.size >= 24
      )
        continue;
      state.toolIds.add(item.call_id);
      let result: any;
      try {
        result = await this.executeTool(
          id,
          item.name,
          JSON.parse(item.arguments),
        );
      } catch {
        result = { error: 'SUPPORT_UNAVAILABLE', actionCompleted: false };
      }
      if (state.socket.readyState === WebSocket.OPEN)
        state.socket.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: item.call_id,
              output: JSON.stringify(result).slice(0, 16000),
            },
          }),
        );
      ran = true;
    }
    if (ran || state.pending) await this.respond(id);
  }
  async executeTool(
    callId: string,
    name: string,
    args: unknown,
  ): Promise<unknown> {
    if (!validateTool(name, args))
      return { error: 'TOOL_NOT_ALLOWED_OR_INVALID_ARGUMENTS' };
    const call = await this.prisma.telephoneCall.findUnique({
      where: { id: callId },
    });
    if (!call || call.status !== 'ACTIVE' || call.deadlineAt <= new Date())
      return { error: 'CALL_INACTIVE' };
    const config = await this.prisma.telephoneConfig.findUnique({
      where: { id: 'singleton' },
    });
    if (!config?.enabled || !this.readiness().ready)
      return { error: 'ASSISTANT_DISABLED' };
    const input = args as any;
    if (name === 'read_platform_knowledge')
      return runMaziumTool(this.prisma, undefined, name, input);
    if (name === 'search_public_listings') {
      const rows = await this.prisma.listing.findMany({
        where: {
          status: 'ACTIVE',
          type: 'CLASSIFIED',
          deletedAt: null,
          OR: [
            { make: { contains: input.query.trim(), mode: 'insensitive' } },
            { model: { contains: input.query.trim(), mode: 'insensitive' } },
          ],
        },
        take: 5,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          make: true,
          model: true,
          year: true,
          mileage: true,
          price: true,
          slug: true,
        },
      });
      return {
        checkedAt: new Date().toISOString(),
        listings: rows.map((row) => ({
          ...row,
          url: `https://carmazium.com/buy-cars/${encodeURIComponent(row.slug)}`,
        })),
        warning:
          'Current public retail records; availability must be confirmed. No dealer auction data.',
      };
    }
    if (name === 'begin_verification') {
      if (call.userId && call.verifiedUntil && call.verifiedUntil > new Date())
        return { verified: true };
      const code = randomBytes(8).toString('hex').toUpperCase();
      await this.prisma.telephoneCall.update({
        where: { id: callId },
        data: {
          pairingHash: hashPairing(code),
          pairingExpiresAt: new Date(Date.now() + 120000),
        },
      });
      return {
        url: 'https://carmazium.com/dashboard/telephone',
        code,
        expiresInSeconds: 120,
        instruction:
          'Sign in yourself, then enter this CALL PAIRING code on the website. Never disclose your password or login code by phone.',
      };
    }
    if (name === 'human_transfer') {
      if (!this.readiness().checks.transferDestination)
        return { error: 'HUMAN_TRANSFER_UNAVAILABLE' };
      const won = await this.prisma.telephoneCall.updateMany({
        where: { id: callId, transferRequestedAt: null, status: 'ACTIVE' },
        data: {
          transferRequestedAt: new Date(),
          status: 'TRANSFER_REQUESTED',
          outcome: 'TRANSFER_REQUESTED',
        },
      });
      if (!won.count) return { error: 'TRANSFER_ALREADY_REQUESTED' };
      try {
        await this.provider(call.providerCallId, 'refer', {
          target_uri: `tel:${process.env.TELEPHONE_HUMAN_NUMBER}`,
        });
        return { transferRequested: true, humanAnswered: false };
      } catch {
        await this.prisma.telephoneCall.update({
          where: { id: callId },
          data: { status: 'ACTIVE', outcome: 'TRANSFER_FAILED' },
        });
        return {
          error: 'TRANSFER_FAILED',
          instruction: 'Offer a support ticket. Do not retry transfer.',
        };
      }
    }
    let userId: string | undefined;
    if (call.userId && call.verifiedUntil && call.verifiedUntil > new Date()) {
      const user = await this.prisma.user.findUnique({
        where: { id: call.userId },
        select: {
          id: true,
          isEmailVerified: true,
          deletedAt: true,
          lockoutUntil: true,
        },
      });
      if (
        user?.isEmailVerified &&
        !user.deletedAt &&
        (!user.lockoutUntil || user.lockoutUntil <= new Date())
      )
        userId = user.id;
    }
    if (name === 'search_dealer_auctions') {
      if (!userId) return { error: 'WEBSITE_VERIFICATION_REQUIRED' };
      const actor = await resolveDealerActor(this.prisma, userId);
      if (!actor?.isVerified || !hasDealerPermission(actor, 'VIEW_TRADE'))
        return { error: 'VERIFIED_DEALER_REQUIRED' };
      const auctions = await this.prisma.auction.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          startTime: { lte: new Date() },
          endTime: { gt: new Date() },
          listing: {
            deletedAt: null,
            status: 'ACTIVE',
            OR: [
              { make: { contains: input.query.trim(), mode: 'insensitive' } },
              { model: { contains: input.query.trim(), mode: 'insensitive' } },
            ],
          },
        },
        take: 5,
        orderBy: { endTime: 'asc' },
        select: {
          id: true,
          startTime: true,
          endTime: true,
          startingBid: true,
          listing: {
            select: { make: true, model: true, year: true, mileage: true },
          },
        },
      });
      return {
        checkedAt: new Date().toISOString(),
        auctions,
        limitation:
          'Live starting prices and timing only. No reserve price, seller identity, bids or payment actions. Use the dealer website for bidding.',
      };
    }
    if (
      ['read_my_account', 'read_my_listings', 'read_my_auctions'].includes(name)
    )
      return runMaziumTool(this.prisma, userId, name, input);
    if (name === 'request_callback' && !userId)
      return { error: 'WEBSITE_VERIFICATION_REQUIRED' };
    if (name === 'request_callback') {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { phone: true, isPhoneVerified: true },
      });
      if (!user?.phone || !user.isPhoneVerified)
        return {
          error: 'VERIFIED_ACCOUNT_PHONE_REQUIRED',
          instruction:
            'Update and verify your phone in your website profile, or request a human.',
        };
    }
    const ticket = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${callId}), 2)::text`;
      return tx.telephoneTicket.upsert({
        where: { callId_kind: { callId, kind: name } },
        create: { callId, kind: name, category: input.category },
        update: {},
      });
    });
    await this.prisma.telephoneCall.update({
      where: { id: callId },
      data: {
        summary: `${ticket.kind}: ${ticket.category}`,
        outcome:
          name === 'request_callback' ? 'CALLBACK_REQUESTED' : 'TICKET_CREATED',
      },
    });
    return {
      ticketId: ticket.id,
      status: ticket.status,
      category: ticket.category,
      callbackTimePromised: false,
    };
  }
  async pair(userId: string, code: string) {
    this.requireStorage();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isEmailVerified: true, deletedAt: true, lockoutUntil: true },
    });
    if (
      !user?.isEmailVerified ||
      user.deletedAt ||
      (user.lockoutUntil && user.lockoutUntil > new Date())
    )
      throw new ForbiddenException('A verified active account is required');
    const result = await this.prisma.telephoneCall.updateMany({
      where: {
        pairingHash: hashPairing(code.toUpperCase()),
        pairingExpiresAt: { gt: new Date() },
        userId: null,
        status: 'ACTIVE',
        deadlineAt: { gt: new Date() },
      },
      data: {
        userId,
        verifiedUntil: new Date(Date.now() + 300000),
        pairingHash: null,
        pairingExpiresAt: null,
      },
    });
    if (result.count !== 1)
      throw new BadRequestException(
        'Call pairing code is invalid, expired or already used',
      );
    return { verified: true, expiresInSeconds: 300 };
  }
  async revoke(userId: string) {
    this.requireStorage();
    await this.prisma.telephoneCall.updateMany({
      where: { userId, status: { in: ACTIVE } },
      data: { userId: null, verifiedUntil: null, pairingHash: null },
    });
    return { revoked: true };
  }
  async resolveTicket(actorId: string, id: string) {
    this.requireStorage();
    return this.prisma.$transaction(async (tx) => {
      const ticket = await tx.telephoneTicket.update({
        where: { id },
        data: { status: 'RESOLVED' },
      });
      await tx.telephoneAudit.create({
        data: { actorId, action: `RESOLVE_TICKET:${id}` },
      });
      return ticket;
    });
  }
  async callbackContact(actorId: string, id: string) {
    this.requireStorage();
    const ticket = await this.prisma.telephoneTicket.findUnique({
      where: { id },
      include: { call: { select: { userId: true } } },
    });
    if (
      ticket?.kind !== 'request_callback' ||
      ticket.status !== 'OPEN' ||
      !ticket.call.userId
    )
      throw new BadRequestException('No active verified callback');
    const contact = await this.prisma.user.findUnique({
      where: { id: ticket.call.userId },
      select: { phone: true, isPhoneVerified: true, deletedAt: true },
    });
    await this.prisma.telephoneAudit.create({
      data: { actorId, action: `VIEW_CALLBACK_CONTACT:${id}` },
    });
    if (!contact?.isPhoneVerified || contact.deletedAt) return { phone: null };
    return { phone: contact.phone };
  }
  async end(id: string, reason: string) {
    const state = this.connections.get(id);
    if (state?.ending) return;
    if (state) state.ending = true;
    try {
      // A local call can be terminated even while the database is unavailable.
      const call = state
        ? null
        : await this.prisma.telephoneCall.findUnique({ where: { id } });
      if (!state && (!call || !ACTIVE.includes(call.status))) return;
      try {
        await this.provider(
          state?.providerId || call!.providerCallId,
          'hangup',
        );
      } catch {
        await this.prisma.telephoneCall
          .update({ where: { id }, data: { outcome: 'HANGUP_RETRY_REQUIRED' } })
          .catch(() => undefined);
        return;
      }
      if (state) {
        clearTimeout(state.timer);
        this.connections.delete(id);
        state.socket.close();
      }
      await this.prisma.telephoneCall.updateMany({
        where: { id, status: { in: ACTIVE }, outcome: 'IN_PROGRESS' },
        data: { outcome: reason },
      });
      await this.prisma.telephoneCall.updateMany({
        where: { id, status: { in: ACTIVE } },
        data: {
          status: 'ENDED',
          endedAt: new Date(),
          pairingHash: null,
          pairingExpiresAt: null,
          verifiedUntil: null,
        },
      });
    } finally {
      if (state) state.ending = false;
    }
  }
  private async stopAll(reason: string) {
    const calls = await this.prisma.telephoneCall.findMany({
      where: { status: { in: ACTIVE } },
      select: { id: true },
      take: 100,
    });
    await Promise.all(calls.map((call) => this.end(call.id, reason)));
  }
  @Interval(5000)
  async watchdog() {
    if (!this.storageReady() || this.checking) return;
    this.checking = true;
    try {
      const config = await this.prisma.telephoneConfig.findUnique({
        where: { id: 'singleton' },
      });
      const calls = await this.prisma.telephoneCall.findMany({
        where: {
          status: { in: ACTIVE },
          ...(!config?.enabled || !this.readiness().ready
            ? {}
            : {
                OR: [
                  { deadlineAt: { lte: new Date() } },
                  { outcome: 'HANGUP_RETRY_REQUIRED' },
                ],
              }),
        },
        select: { id: true },
        take: 100,
      });
      await Promise.all(
        calls.map((call) => this.end(call.id, 'WATCHDOG_LIMIT')),
      );
      // Revoke deleted accounts; no contact details are copied into call history.
      await this.prisma
        .$executeRaw`UPDATE telephone_calls c SET "userId" = NULL, "verifiedUntil" = NULL WHERE "userId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c."userId" AND u."deletedAt" IS NULL)`;
    } catch {
      // A storage outage must stop locally controlled calls, not leave them open.
      await Promise.all(
        [...this.connections.keys()].map((id) =>
          this.end(id, 'STORAGE_FAILURE').catch(() => undefined),
        ),
      );
    } finally {
      this.checking = false;
    }
  }
  @Interval(3600000)
  async retain() {
    if (!this.storageReady()) return;
    await this.prisma.telephoneCall
      .deleteMany({
        where: {
          status: 'ENDED',
          startedAt: { lt: new Date(Date.now() - 7 * 86400000) },
        },
      })
      .catch(() => undefined);
    await this.prisma.telephoneAudit
      .deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - 90 * 86400000) } },
      })
      .catch(() => undefined);
  }
  async onModuleDestroy() {
    this.stopping = true;
    await Promise.all(
      [...this.connections.keys()].map((id) =>
        this.end(id, 'SERVER_SHUTDOWN').catch(() => undefined),
      ),
    );
  }
}
