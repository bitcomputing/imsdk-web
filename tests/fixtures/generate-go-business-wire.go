package main

import (
	"encoding/base64"
	"encoding/json"
	"google.golang.org/protobuf/proto"
	"im-server/commons/pbdefines/pbobjs"
	"os"
)

func main() {
	rows := []*pbobjs.Conversation{}
	for i, kind := range []string{"normal_dm", "owner_avatar_dm", "normal_group", "mindlink_group", "avatar_pair_group"} {
		channel := pbobjs.ChannelType_Private
		if i >= 2 {
			channel = pbobjs.ChannelType_Group
		}
		b := &pbobjs.ConversationBusiness{Type: kind}
		if i == 1 || i >= 3 {
			b.BusinessId = "1111111111111111111111111111111111111111111111111111111111111111"
		}
		if i == 1 {
			b.AvatarIds = []string{"avatar-a"}
		}
		if i == 4 {
			b.AvatarIds = []string{"avatar-a", "avatar-b"}
			b.ReadOnly = true
		}
		row := &pbobjs.Conversation{TargetId: kind + "-target", ChannelType: channel, SortTime: 1795564800000 + int64(i), SyncTime: 1795564800100 + int64(i), Business: b}
		if i == 0 || i == 2 {
			row.Business = nil
		}
		if i == 4 {
			row.UnreadCount = 3
			row.UndisturbType = 1
		}
		rows = append(rows, row)
	}
	list := &pbobjs.QryConversationsResp{Conversations: rows, IsFinished: true}
	out := map[string]string{}
	for key, value := range map[string]proto.Message{"list": list} {
		data, err := proto.Marshal(value)
		if err != nil {
			panic(err)
		}
		out[key] = base64.StdEncoding.EncodeToString(data)
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(out); err != nil {
		panic(err)
	}
}
