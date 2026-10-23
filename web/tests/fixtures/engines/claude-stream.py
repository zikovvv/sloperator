#!/usr/bin/env python3
"""Stream mode of the fake claude: stays up between turns like the real CLI, running each user
message as one turn of the bash script, answering interrupts, and keeping BG's background work
going until it finishes on its own."""
import json, os, queue, signal, subprocess, sys, threading, time

script, args = sys.argv[1], sys.argv[2:]
out = sys.stdout
def say(obj): out.write(json.dumps(obj) + "\n"); out.flush()
def result(): say({"type": "result", "total_cost_usd": 0.1, "duration_ms": 10, "num_turns": 1,
                   "usage": {"input_tokens": 1, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0, "output_tokens": 1}})

lines = queue.Queue()
def read_stdin():
    for line in sys.stdin:
        lines.put(line)
    lines.put(None)
threading.Thread(target=read_stdin, daemon=True).start()

turn = None          # the bash process of the turn in progress
waiting = []         # user messages that arrived while a turn ran
background_due = None   # when BG's work finishes
kill_due = None         # when an interrupted turn that would not stop gets the hard signal
env = dict(os.environ, FAKE_TURN_ONLY="1")

stubborn = False
def start(text):
    global turn, background_due, stubborn
    stubborn = "STUBBORN" in text or "DEAFEND" in text
    if "STUBBORN" in text: signal.signal(signal.SIGTERM, signal.SIG_IGN)   # the whole process shrugs off the polite signal
    turn = subprocess.Popen(["/bin/bash", script, *args, text], env=env, stdin=subprocess.DEVNULL, start_new_session=True)
    if "BG" in text: background_due = time.time() + float(os.environ.get("FAKE_BG_SECONDS", "2"))   # a test can make it last

while True:
    # An interrupted turn that ignores the polite signal is killed, unless it is meant to shrug it off.
    if turn is not None and kill_due and time.time() >= kill_due and turn.poll() is None and not stubborn:
        os.killpg(turn.pid, signal.SIGKILL)
    if turn is not None and turn.poll() is not None:
        code = turn.returncode; turn = None; kill_due = None
        if code in (-signal.SIGTERM, -signal.SIGKILL, 143):
            say({"type": "result", "is_error": True, "subtype": "error_during_execution", "errors": ["Interrupted"]})
        elif code != 0:
            sys.exit(code)
        if waiting: start(waiting.pop(0))
    # BG's work completes on its own, and the CLI then speaks up by itself, as the real one does.
    if background_due and time.time() >= background_due and turn is None:
        background_due = None
        say({"type": "system", "subtype": "background_tasks_changed", "tasks": []})
        say({"type": "system", "subtype": "task_notification", "task_id": "b1", "status": "completed", "summary": "run the whole suite"})
        say({"type": "system", "subtype": "task_notification", "task_id": "a1", "status": "completed", "summary": "review the change"})
        say({"type": "assistant", "message": {"content": [{"type": "text", "text": "BG finished: the suite passed and the review is in."}]}})
        result()
    try:
        line = lines.get(timeout=0.1)
    except queue.Empty:
        continue
    if line is None:
        # stdin closed: the process ends with its turn, and whatever ran in the background is cut short.
        if turn is not None: turn.wait()
        if background_due:
            say({"type": "system", "subtype": "background_tasks_changed", "tasks": []})
            say({"type": "system", "subtype": "task_notification", "task_id": "b1", "status": "stopped", "summary": "run the whole suite"})
        sys.exit(0)
    try: message = json.loads(line)
    except ValueError: continue
    if message.get("type") == "user":
        text = "".join(part.get("text", "") for part in message["message"]["content"])
        if turn is not None: waiting.append(text)
        else: start(text)
    elif message.get("type") == "control_request" and message["request"]["subtype"] == "interrupt":
        say({"type": "control_response", "response": {"subtype": "success", "request_id": message["request_id"], "response": {}}})
        if turn is not None:
            kill_due = time.time() + 1
            try: os.killpg(turn.pid, signal.SIGTERM)
            except ProcessLookupError: pass
