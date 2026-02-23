#!/bin/bash
# Stop XHS Insurance Agent

cd "$(dirname "$0")/.."

if [ -f data/xhs-agent.pid ]; then
    PID=$(cat data/xhs-agent.pid)
    if kill -0 "$PID" 2>/dev/null; then
        echo "Stopping XHS Agent (PID: $PID)..."
        kill "$PID"
        rm -f data/xhs-agent.pid
        echo "Stopped."
    else
        echo "Process not running (stale PID file)"
        rm -f data/xhs-agent.pid
    fi
else
    echo "No PID file found. Looking for running process..."
    pkill -f "tsx src/index.ts" && echo "Stopped." || echo "No running process found."
fi
