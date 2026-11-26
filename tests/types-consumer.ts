import IM, { ConversationBusiness } from '../src/index';

const im = IM.init({ appkey: 'fixture', serverList: ['localhost'] });
async function consumer() {
  const { conversations } = await im.getConversations({ count: 50, time: 0, order: 0, conversationType: 2 });
  const row = conversations[0];
  const business: ConversationBusiness | undefined = row.business;
  const avatarIds: string[] = business?.avatarIds ?? [];
  const unread: number | undefined = row.unreadCount;
  return { avatarIds, unread };
}
void consumer;
