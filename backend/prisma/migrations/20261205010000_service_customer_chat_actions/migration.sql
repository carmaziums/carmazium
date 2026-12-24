-- Extend audit vocabulary without changing existing rows, RLS or append-only protection.
ALTER TABLE service_customer_action_events
    DROP CONSTRAINT service_customer_action_events_action_check,
    ADD CONSTRAINT service_customer_action_events_action_check CHECK (action IN (
        'QUOTATION_CREATED', 'CAPACITY_HELD', 'CAPACITY_CANCELLED', 'BOOKING_CREATED', 'BOOKING_CANCELLED', 'CHECKOUT_REQUESTED',
        'CUSTOMER_JOB_CANCELLED', 'CUSTOMER_COMPLETION_CODE_ISSUED', 'CUSTOMER_DISPUTE_OPENED',
        'CUSTOMER_CHANGE_REQUESTED', 'CUSTOMER_RESCHEDULE_ACCEPTED', 'CUSTOMER_UNPAID_JOB_CANCELLED',
        'CUSTOMER_REVIEW_CREATED', 'CUSTOMER_PAYOUT_REQUESTED', 'CUSTOMER_PAYOUT_RETRY_REQUESTED',
        'CUSTOMER_CASE_NOTE_ADDED', 'CUSTOMER_CASE_FILE_ADDED',
        'CUSTOMER_CHAT_OPENED', 'CUSTOMER_CHAT_MESSAGE_SENT', 'CUSTOMER_CHAT_READ'
    ));

-- statement-break
CREATE INDEX service_customer_chat_message_idx ON service_customer_action_events ("resourceId", "businessOwnerUserId", "actorUserId") WHERE action = 'CUSTOMER_CHAT_MESSAGE_SENT';
