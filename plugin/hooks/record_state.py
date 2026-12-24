#!/usr/bin/env python3
"""Records how the current turn of a Claude Code session is going.

The Cinnamon applet reads one JSON file per session. Only the state and its
timestamps are stored, never prompts or responses.
"""
import json
import os
import re
import sys
import time

EVENTS = {
    "UserPromptSubmit": "prompt",
    "PermissionRequest": "attention",
    "Notification": "attention",
    "Stop": "done",
    "StopFailure": "error",
    "Interrupt": "interrupted",
}

# These finish and wake the session up. Shell commands and monitors may run forever.
FINITE_TASKS = {"subagent", "workflow", "cloud session", "MCP task"}


def state_dir():
    # Same lookup as GLib.get_user_runtime_dir(), used by the applet
    base = (
        os.environ.get("XDG_RUNTIME_DIR")
        or os.environ.get("XDG_CACHE_HOME")
        or os.path.expanduser("~/.cache")
    )
    return os.path.join(base, "cc-applet")


def next_record(previous, payload, now, pid):
    event = EVENTS[payload["hook_event_name"]]
    tasks = payload.get("background_tasks") or []
    return {
        "event": event,
        "at": now,
        "startedAt": now if event == "prompt" else previous.get("startedAt", now),
        "background": any(task.get("type") in FINITE_TASKS for task in tasks),
        # The payload follows the session's "cd" commands, so keep the first folder
        "cwd": previous.get("cwd") or payload.get("cwd", ""),
        "pid": pid,
    }


def read_record(path):
    try:
        with open(path) as file:
            return json.load(file)
    except (OSError, ValueError):
        return {}


def write_record(path, record):
    folder, name = os.path.split(path)
    temporary = os.path.join(folder, f".{name}.{os.getpid()}")
    with open(temporary, "w") as file:
        json.dump(record, file)
    os.replace(temporary, path)


def main():
    payload = json.load(sys.stdin)
    folder = state_dir()
    os.makedirs(folder, mode=0o700, exist_ok=True)
    session = re.sub(r"[^\w-]", "_", payload["session_id"])
    path = os.path.join(folder, f"{session}.json")

    if payload["hook_event_name"] == "SessionEnd":
        if os.path.exists(path):
            os.remove(path)
        return

    now = int(time.time() * 1000)
    # Claude Code spawns this script directly, so it is the parent process
    write_record(path, next_record(read_record(path), payload, now, os.getppid()))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # A failure here must never get in the way of the session
        print(f"cc-applet: {error!r}", file=sys.stderr)
