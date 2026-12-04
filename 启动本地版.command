#!/bin/bash
# 双击运行：在本机起一个只监听 127.0.0.1 的小服务器，打开测距工具。
# 不需要联网，也不需要梯子；关闭终端窗口即停止。
cd "$(dirname "$0")" || exit 1

if [ ! -f dist/index.html ]; then
  echo "还没有构建产物 dist/。"
  echo "请先在项目目录执行：npm install && npm run build"
  read -n 1 -s -r -p "按任意键退出..."
  exit 1
fi

PORT=8088
while lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; do
  PORT=$((PORT + 1))
done

cd dist || exit 1
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER_PID=$!
sleep 1

URL="http://127.0.0.1:$PORT/"
open "$URL" 2>/dev/null || echo "请手动在浏览器打开：$URL"
echo ""
echo "本地版已启动：$URL"
echo "关闭这个终端窗口即可停止。"
wait "$SERVER_PID"
