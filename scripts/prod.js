let fs = require('fs');
let path = require('path');
let { exec, execSync } = require('child_process');
let { version } = require('../package.json');

let pkg = `
{
  "name": "jugglechat-websdk",
  "version": "${version}",
  "description": "JuggleChat SDK, IM, Chat",
  "main": "index.js",
  "types": "index.d.ts",
  "files": ["index.js", "index.d.ts", "README.md", "docs/conversation-business-api_zh.md"],
  "scripts": { },
  "author": "sxiaomahou"
}
`;
let readme = `

### JuggleChat Web SDK

官网: [https://juggle.im/](https://juggle.im/)

43Chat 扩展：[业务会话协议与 Web SDK 接入说明](docs/conversation-business-api_zh.md)。

`;

let dir = path.join(__dirname, '../', 'release');
if(!fs.existsSync(dir)){
  fs.mkdirSync(dir);
}

// 移动 SDK
let url = `dist/juggleim-es-min-${version}.js`;
let cmd = `cp ${url} ${dir}/index.js`;
execSync(cmd);

// 移动 d.ts
url = `src/index.d.ts`;
cmd = `cp ${url} ${dir}/index.d.ts`;
execSync(cmd);

// 写入 package.json
fs.writeFileSync(`${dir}/package.json`, pkg);

// 写入 README.md
fs.writeFileSync(`${dir}/README.md`, readme);
// Ship consumer contract with the local release package.
const consumerDoc = path.join(__dirname, '../docs/conversation-business-api_zh.md');
if (fs.existsSync(consumerDoc)) {
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.copyFileSync(consumerDoc, path.join(dir, 'docs/conversation-business-api_zh.md'));
}
