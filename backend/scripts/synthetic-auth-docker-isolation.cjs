// Verify actual Docker inspect evidence for the dedicated Auth-only runner.
// No Docker commands or network calls here. Never print inspect data: Env can contain keys.
const assert = require('node:assert/strict');
const PORTS = new Set(['54321', '54322']);
function verifyIsolation(network, containers, expectedName) {
  assert.match(expectedName, /^cm-auth-qa-[0-9]+-[0-9]+$/);
  assert.equal(network.Name, expectedName);
  assert.equal(network.Driver, 'bridge');
  assert.equal(network.Internal, true);
  assert.equal(network.EnableIPv6, false);
  assert.equal(network.Options?.['com.docker.network.bridge.host_binding_ipv4'], '127.0.0.1');
  assert.ok(typeof network.Id === 'string' && network.Id.length > 0);
  assert.equal(containers.length, 3, 'Expected only Auth, gateway and DB');
  const ids = containers.map(c => c.Id);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(Object.keys(network.Containers || {}).sort(), ids.slice().sort());
  const roles = new Set(), ports = new Set();
  for (const c of containers) {
    assert.equal(c.State?.Running, true);
    const role = /^\/supabase_(auth|kong|db)_/.exec(c.Name)?.[1];
    assert.ok(role && !roles.has(role), 'Unexpected or duplicate container role');
    roles.add(role);
    const config = c.HostConfig;
    assert.ok(config);
    assert.equal(config.Privileged, false);
    assert.ok(!['host','container'].some(x => (config.NetworkMode || '').startsWith(x)));
    assert.notEqual(config.PidMode, 'host');
    assert.notEqual(config.IpcMode, 'host');
    assert.ok(!(config.CapAdd || []).length);
    assert.ok(!(config.Devices || []).length);
    assert.ok(!(c.Mounts || []).some(m => /docker\.sock|containerd\.sock/i.test(m.Source || '') ||
      /docker\.sock|containerd\.sock/i.test(m.Destination || '')));
    const networks = c.NetworkSettings?.Networks;
    assert.deepEqual(Object.keys(networks || {}), [expectedName]);
    assert.equal(networks[expectedName].NetworkID, network.Id);
    for (const [containerPort, bindings] of Object.entries(c.NetworkSettings?.Ports || {})) {
      if (bindings == null) continue;
      assert.match(containerPort, /^[0-9]+\/tcp$/);
      assert.ok(Array.isArray(bindings) && bindings.length === 1);
      const {HostIp, HostPort} = bindings[0];
      assert.equal(HostIp, '127.0.0.1');
      assert.ok(PORTS.has(HostPort) && !ports.has(HostPort));
      assert.equal(role, HostPort === '54321' ? 'kong' : 'db');
      ports.add(HostPort);
    }
  }
  assert.deepEqual([...roles].sort(), ['auth','db','kong']);
  assert.deepEqual([...ports].sort(), [...PORTS].sort());
  return {internalNetwork:true, loopbackOnly:true, containers:3, boundPorts:2};
}
async function main() {
  // Caller must independently check hosted-runner lease, source and active egress.
  const name = process.env.TRADE_AUTH_QA_NETWORK;
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    assert.ok(input.length <= 1048576);
  }
  const {network, containers} = JSON.parse(input);
  console.log(JSON.stringify(verifyIsolation(network, containers, name)));
}
if (require.main === module) main().catch(() => {
  console.error('Auth-only Docker isolation evidence rejected (details suppressed).');
  process.exitCode = 1;
});
module.exports = {verifyIsolation};
