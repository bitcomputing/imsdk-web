import test from 'node:test';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Proto from '../src/socket/proto.js';
import queryAck from '../src/socket/decoder/query_ack.js';
import query from '../src/socket/encoder/query.js';
import WebConversation from '../src/client/web/conversation.js';
import { COMMAND_TOPICS, EVENT, MESSAGE_TYPE, SIGNAL_NAME } from '../src/enum.js';

const { CONVERSATIONS, GET_CONVERSATION, REMOVE_CONVERSATION, CLEAR_UNREAD } = COMMAND_TOPICS;
const pair = { type: 'avatar_pair_group', businessId: 'pair', avatarIds: ['a', 'b'], readOnly: true };
const pairWire = { channelType: 2, targetId: 'pair-group', business: pair, unreadCount: 3, undisturbType: 1, sortTime: 100 };
const context = {
  getConfig: () => ({}),
  getCurrentUser: () => ({ id: 'owner', token: 'fixture', mentionClearType: 0 }),
  isConnected: () => true,
};

function encode(name, value) {
  return Proto.lookup('codec.' + name).encode(value).finish();
}

async function decode(data, topic = CONVERSATIONS, code = 0) {
  const bytes = encode('QueryAckMsgBody', { index: 1, code, timestamp: 50, data });
  return queryAck(bytes, {
    cache: { get: () => ({ topic }) }, currentUser: context.getCurrentUser(), io: context,
  });
}

const page = rows => encode('QryConversationsResp', { conversations: rows, isFinished: true });

test('Go list bytes carry optional metadata only on special conversations', async () => {
  const { list } = JSON.parse(readFileSync(new URL('./fixtures/go-business-wire.json', import.meta.url)));
  const response = await decode(Buffer.from(list, 'base64'));
  assert.equal(response.code, 0);
  assert.equal(Object.hasOwn(response, "pairHasNew"), false);
  assert.deepEqual(response.conversations.map(row => row.business?.type), [
    undefined, 'owner_avatar_dm', undefined, 'mindlink_group', 'avatar_pair_group',
  ]);
  const row = response.conversations.at(-1);
  assert.equal(row.business.readOnly, true);
  assert.equal(row.unreadCount, 3);
  assert.equal(row.undisturbType, 1);
  assert.equal(row.seenState, undefined);
  assert.deepEqual(row.business.avatarIds, ['avatar-a', 'avatar-b']);
});

test('the SDK passes through optional business metadata without interpreting its type', async () => {
  const future = { type: 'future-business-kind' };
  const normal = { channelType: 1, targetId: 'person', subChannel: 'work' };
  const system = { channelType: 4, targetId: 'system' };
  const { code, conversations } = await decode(page([normal, system, { ...pairWire, business: future }]));
  assert.equal(code, 0);
  assert.equal(conversations[0].subChannel, 'work');
  assert.equal(conversations[0].business, undefined);
  assert.equal(conversations[1].business, undefined);
  assert.equal(conversations[2].business.type, future.type);
  assert.equal((await decode(undefined, CONVERSATIONS, 19008)).code, 19008);
});

test('owner list uses the existing pagination and channel/tag request fields', async () => {
  const data = { topic: CONVERSATIONS, userId: 'owner', time: 456, count: 9, order: 1, conversationType: 2, tag: 'tag', exceptTag: 'except' };
  const { buffer } = await query({ data, index: 1 }, context);
  const body = Proto.lookup('codec.QueryMsgBody').decode(buffer);
  const request = Proto.lookup('codec.QryConversationsReq').decode(body.data);
  assert.equal(body.targetId, 'owner');
  assert.deepEqual({ ...request }, { startTime: 456, count: 9, order: 1, channelType: 2, tag: 'tag', exceptTag: 'except', kinds: [] });
});

function client() {
  let who = context.getCurrentUser();
  const requests = [];
  const events = [];
  const io = {
    ...context,
    getCurrentUser: () => who,
    on() {},
    emit(...args) { events.push(args); },
    sendCommand(_signal, data, cb) { requests.push({ data, cb }); },
  };
  return {
    api: WebConversation(io, { emit() {} }), requests, events,
    setUser(user) { who = user; },
  };
}

test('the list and writes use the existing native topics', async () => {
  const current = client();
  const pending = current.api.getConversations({ count: 7, time: 100 });
  const { data, cb } = current.requests.shift();
  assert.equal(data.topic, CONVERSATIONS);
  assert.equal(data.time, 100);
  assert.equal(current.api.setConversationSeen, undefined);
  assert.equal(current.api.syncConversations, undefined);
  cb({ code: 0, conversations: [], isFinished: true });
  assert.deepEqual(await pending, { conversations: [], isFinished: true });

  const remove = current.api.removeConversation([{ conversationId: 'ordinary', conversationType: 1 }]);
  const legacy = current.requests.shift();
  assert.equal(legacy.data.topic, REMOVE_CONVERSATION);
  legacy.cb({ code: 0, timestamp: 100 });
  await remove;
});

test('a late list after an account change is rejected', async () => {
  const optedIn = client();
  const pending = optedIn.api.getConversations();
  optedIn.setUser({ id: 'other', token: 'other' });
  optedIn.requests.shift().cb({ code: 0, conversations: [], isFinished: true });
  await assert.rejects(pending, e => e.code === 25002);
  const legacy = client();
  const original = legacy.api.getConversations();
  const { data, cb } = legacy.requests.shift();
  assert.equal(data.topic, CONVERSATIONS);
  cb({ code: 0, conversations: [], isFinished: true });
  assert.deepEqual(await original, { conversations: [], isFinished: true });
});

test('native clear and delete reject permission errors without local success events', async () => {
  const current = client();
  const row = { conversationId: 'pair-group', conversationType: 2, unreadIndex: 7 };
  const cleared = current.api.clearUnreadcount(row);
  let request = current.requests.shift();
  assert.equal(request.data.topic, CLEAR_UNREAD);
  assert.equal(request.data.conversations.unreadIndex, 7);
  request.cb({ code: 19008 });
  await assert.rejects(cleared, err => err.code === 19008);

  const removed = current.api.removeConversation([row]);
  request = current.requests.shift();
  assert.equal(request.data.topic, REMOVE_CONVERSATION);
  request.cb({ code: 19008 });
  await assert.rejects(removed, err => err.code === 19008);
  assert.deepEqual(current.events, []);
});

test('native clear and delete keep the explicit subchannel on the wire', async () => {
  const user = context.getCurrentUser();
  const io = { ...context, getCurrentUser: () => user };
  const row = { conversationType: 2, conversationId: 'group', unreadIndex: 7, subChannel: 'topic' };
  for (const [topic, reqType] of [[CLEAR_UNREAD, 'ClearUnreadReq'], [REMOVE_CONVERSATION, 'DelConversationReq']]) {
    const { buffer } = await query({ data: { topic, userId: user.id, conversations: [row] }, index: 1 }, io);
    const request = Proto.lookup('codec.QueryMsgBody').decode(buffer);
    const [target] = Proto.lookup('codec.' + reqType).decode(request.data).conversations;
    assert.equal(request.targetId, user.id);
    assert.equal(target.subChannel, 'topic');
    assert.equal(target.latestReadIndex, topic === CLEAR_UNREAD ? 7 : 0);
  }
});

test('read-only rows use the native pin, manual unread and mute APIs for the current user', async () => {
  const current = client();
  const row = { conversationId: 'pair-group', conversationType: 2, business: pair };
  for (const [method, topic, field, value, requestType, items] of [
    ['setTopConversation', COMMAND_TOPICS.TOP_CONVERSATION, 'isTop', true, 'ConversationsReq', 'conversations'],
    ['markUnread', COMMAND_TOPICS.MARK_CONVERSATION_UNREAD, 'unreadTag', 1, 'ConversationsReq', 'conversations'],
    ['disturbConversation', COMMAND_TOPICS.MUTE_CONVERSATION, 'undisturbType', 1, 'UndisturbConversReq', 'items'],
  ]) {
    const pending = current.api[method]({ ...row, [field]: value });
    const { data, cb } = current.requests.shift();
    assert.equal(data.topic, topic);
    const { buffer } = await query({ data, index: 1 }, context);
    const envelope = Proto.lookup('codec.QueryMsgBody').decode(buffer);
    const [target] = Proto.lookup('codec.' + requestType).decode(envelope.data)[items];
    assert.equal(envelope.targetId, 'owner');
    assert.equal(target.targetId, 'pair-group');
    assert.equal(target.channelType, 2);
    assert.equal(target[field], 1);
    cb({ code: 19008 });
    await assert.rejects(pending, err => err.code === 19008);
  }
  assert.deepEqual(current.events, []);
});

test('business detail and pinned rows use the existing native SDK queries', async () => {
  const { GET_CONVERSATION, QUERY_TOP_CONVERSATIONS } = COMMAND_TOPICS;
  const current = client();
  const row = { conversationType: 2, conversationId: 'pair-group' };
  const pending = current.api.getConversation(row);
  let { data, cb } = current.requests.shift();
  assert.equal(data.topic, GET_CONVERSATION);
  const { buffer } = await query({ data, index: 1 }, context);
  const request = Proto.lookup('codec.QueryMsgBody').decode(buffer);
  assert.equal(request.targetId, 'owner');
  assert.equal(Proto.lookup('codec.QryConverReq').decode(request.data).targetId, row.conversationId);
  const detail = await decode(encode('Conversation', { ...pairWire, latestReadIndex: 4, latestUnreadIndex: 7 }), GET_CONVERSATION);
  cb(detail);
  const { conversation } = await pending;
  assert.equal(conversation.latestReadIndex, 4);
  assert.equal(conversation.latestUnreadIndex, 7);
  assert.deepEqual({ ...conversation.business }, pair);
  assert.equal((await decode(undefined, GET_CONVERSATION, 19008)).code, 19008);

  const pinned = current.api.getTopConversations({ time: 100, order: 1 });
  ({ data, cb } = current.requests.shift());
  assert.equal(data.topic, QUERY_TOP_CONVERSATIONS);
  const encoded = await query({ data, index: 1 }, context);
  const envelope = Proto.lookup('codec.QueryMsgBody').decode(encoded.buffer);
  const pins = Proto.lookup('codec.QryTopConversReq').decode(envelope.data);
  assert.deepEqual({ ...pins }, { startTime: 100, order: 1 });
  assert.equal(pins.order, 1);
  cb(await decode(page([{ ...pairWire, isTop: 1 }]), QUERY_TOP_CONVERSATIONS));
  assert.deepEqual({ ...(await pinned).conversations[0].business }, pair);
});

test('native conversation cache preserves newer unread and identifies a subchannel for deletion', async () => {
  const { default: common } = await import('../src/common/common.js');
  const cache = common.ConversationUtils();
  const root = { conversationType: 2, conversationId: 'group', latestReadIndex: 7, latestUnreadIndex: 8,
    latestMessage: { flags: 10, unreadIndex: 8, sentTime: 100 } };
  const thread = { ...root, subChannel: 'thread', latestMessage: { ...root.latestMessage } };
  cache.add([root, thread]);
  assert.equal(cache.get().length, 2);
  assert.equal(cache.read({ ...root, unreadIndex: 7 }, 1)[0].unreadCount, 1);
  assert.equal(cache.read({ ...root, unreadIndex: 6 }, 1)[0].latestReadIndex, 7);
  assert.equal(cache.remove({ ...thread, time: 100 }).subChannel, 'thread');
  assert.equal(cache.get().length, 1);
  assert.equal(cache.get()[0].subChannel, undefined);
});

test('native snapshots seed the same realtime unread counter for classified conversations', async () => {
  for (const source of ['list', 'detail', 'message-before-list']) {
    const bus = new EventEmitter();
    const emitter = new EventEmitter();
    let receive;
    let updated;
    const api = WebConversation({
      ...context,
      on: bus.on.bind(bus),
      emit: bus.emit.bind(bus),
      sendCommand(_signal, _data, cb) { receive = cb; },
    }, emitter);
    emitter.on(EVENT.CONVERSATION_CHANGED, ({ conversations }) => { [updated] = conversations; });
    const push = (index) => bus.emit(SIGNAL_NAME.CMD_CONVERSATION_CHANGED, {
      name: MESSAGE_TYPE.TEXT, flags: 10, conversationType: 2, conversationId: 'pair-group',
      unreadIndex: index, sentTime: 100 + index, messageId: `message-${index}`,
    });
    const row = {
      conversationType: 2, conversationId: 'pair-group', business: pair,
      latestReadIndex: 3, latestUnreadIndex: 8, unreadCount: 5, sortTime: 108,
      latestMessage: { flags: 8, sentTime: 107, messageId: 'message-8' },
    };
    if (source === 'message-before-list') push(9);
    if (source === 'detail') {
      const detail = api.getConversation(row);
      receive({ code: 0, conversation: row });
      assert.equal((await detail).conversation.unreadCount, 5);
    } else {
      const list = api.getConversations({ conversationType: 2 });
      receive({ code: 0, conversations: [row], isFinished: true });
      const result = await list;
      assert.equal(result.conversations[0].unreadCount, 5);
      assert.equal(result.conversations[0].sortTime, 108);
    }
    push(source === 'message-before-list' ? 10 : 9);
    assert.equal(updated.latestReadIndex, 3, source);
    assert.equal(updated.unreadCount, source === 'message-before-list' ? 7 : 6, source);
    assert.deepEqual(updated.business, pair, source);
  }
});

test('business metadata does not change the original clear-unread choices', async () => {
  for (const mentionClearType of [0, 1]) {
    const io = { ...context, getCurrentUser: () => ({ ...context.getCurrentUser(), mentionClearType }) };
    for (const business of [undefined, pair]) {
      const { buffer } = await query({ data: { topic: CLEAR_UNREAD, userId: 'owner',
        conversations: [{ conversationType: 2, conversationId: 'group', unreadIndex: 7, business }],
      }, index: 1 }, io);
      const envelope = Proto.lookup('codec.QueryMsgBody').decode(buffer);
      const [row] = Proto.lookup('codec.ClearUnreadReq').decode(envelope.data).conversations;
      assert.equal(row.latestReadIndex, mentionClearType === 0 ? 7 : 0);
    }
  }
});

test('IM-server sta owner list negotiation, cursor, kinds, pairUnread, and DownMsg business round-trip', async () => {
  const { buffer } = await query({
    data: {
      topic: CONVERSATIONS, userId: 'owner', time: 0, count: 50, order: 0,
      ownerBusinessList: true, ownerListCursor: 'cur-1', kinds: ['avatar_pair_group'], checkPairUnread: true,
    },
    index: 9,
  }, context);
  const env = Proto.lookup('codec.QueryMsgBody').decode(buffer);
  const req = Proto.lookup('codec.QryConversationsReq').decode(env.data);
  assert.equal(req.ownerBusinessList, true);
  assert.equal(req.ownerListCursor, 'cur-1');
  assert.deepEqual(req.kinds, ['avatar_pair_group']);
  assert.equal(req.checkPairUnread, true);

  // QryConverReq carries ownerBusinessList=52 and subChannel=5
  const single = await query({
    data: { topic: GET_CONVERSATION, userId: 'owner', conversation: { conversationType: 1, conversationId: 'ma1', subChannel: '', ownerBusinessList: true } },
    index: 10,
  }, context);
  const singleEnv = Proto.lookup('codec.QueryMsgBody').decode(single.buffer);
  const singleReq = Proto.lookup('codec.QryConverReq').decode(singleEnv.data);
  assert.equal(singleReq.ownerBusinessList, true);
  assert.equal(singleReq.targetId, 'ma1');

  // QryConversationsResp distinguishes unset pairUnread (undefined) from explicit false
  const Resp = Proto.lookup('codec.QryConversationsResp');
  const Ack = Proto.lookup('codec.QueryAckMsgBody');
  const cache = new Map([[11, { topic: CONVERSATIONS, targetId: 'owner' }], [12, { topic: CONVERSATIONS, targetId: 'owner' }]]);
  const noPairBytes = Ack.encode(Ack.create({
    index: 11, code: 0, timestamp: 1,
    data: Resp.encode(Resp.create({ ownerBusinessList: true, ownerListCursor: 'next-1', isFinished: false })).finish(),
  })).finish();
  const decodedNoPair = await queryAck(noPairBytes, { cache, currentUser: context.getCurrentUser(), io: context });
  assert.equal(decodedNoPair.ownerBusinessList, true);
  assert.equal(decodedNoPair.ownerListCursor, 'next-1');
  assert.equal('pairUnread' in decodedNoPair, false);

  const falsePairBytes = Ack.encode(Ack.create({
    index: 12, code: 0, timestamp: 1,
    data: Resp.encode(Resp.create({ ownerBusinessList: true, isFinished: true, pairUnread: false })).finish(),
  })).finish();
  const decodedFalsePair = await queryAck(falsePairBytes, { cache, currentUser: context.getCurrentUser(), io: context });
  assert.equal(decodedFalsePair.pairUnread, false);

  // DownMsg.conversationBusiness (tag 39) surfaces as message.business
  const DownMsg = Proto.lookup('codec.DownMsg');
  const rawDown = DownMsg.decode(DownMsg.encode(DownMsg.create({
    targetId: 'ma1', type: 1, msgId: 'm1', msgType: 'jg:text', msgTime: 100, senderId: 'ma1',
    msgContent: new TextEncoder().encode(JSON.stringify({ content: 'hi' })),
    conversationBusiness: { type: 'owner_avatar_dm' },
  })).finish());
  const msgSetBytes = Ack.encode(Ack.create({
    index: 13, code: 0, timestamp: 1,
    data: Proto.lookup('codec.DownMsgSet').encode(Proto.lookup('codec.DownMsgSet').create({ msgs: [rawDown], isFinished: true })).finish(),
  })).finish();
  cache.set(13, { topic: 'sync_msgs', targetId: 'owner' });
  const synced = await queryAck(msgSetBytes, { cache, currentUser: context.getCurrentUser(), io: context });
  assert.equal(synced.messages[0].business?.type, 'owner_avatar_dm');
});
