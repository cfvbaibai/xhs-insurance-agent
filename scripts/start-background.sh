#!/bin/bash
# Start XHS Insurance Agent in background using nohup

cd "$(dirname "$0")/.."

# Ensure logs directory exists
mkdir -p data/logs

# Kill existing process if running
if [ -f data/xhs-agent.pid ]; then
    OLD_PID=$(cat data/xhs-agent.pid)
    if kill -0 "$OLD_PID" 2>/dev/null; then
        echo "Stopping existing process (PID: $OLD_PID)..."
        kill "$OLD_PID"
        sleep 2
    fi
    rm -f data/xhs-agent.pid
fi

# Start in background
echo "Starting XHS Insurance Agent..."
nohup npx tsx src/index.ts --scheduled \
    >> data/logs/nohup-out.log 2>&1 &

# Save PID
echo $! > data/xhs-agent.pid
echo "Started with PID: $(cat data/xhs-agent.pid)"
echo ""
echo "Logs:"
echo "  tail -f data/logs/nohup-out.log"
echo ""
echo "Stop:"
echo "  kill \$(cat data/xhs-agent.pid)"
