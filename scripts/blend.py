"""Small helpers for the keeper's Blend liquidator (scripts/keeper.sh).

Blend publishes plain Soroban events, so the CLI hands their topics over as
base64 XDR. This decodes just what the keeper needs, with no dependencies.

    python3 scripts/blend.py borrowers < events.jsonl   # who has borrowed
    python3 scripts/blend.py repay <bid_d_tokens> <d_rate>
"""

import base64
import json
import struct
import sys

SCV_SYMBOL = 15
SCV_ADDRESS = 18


def crc16(data: bytes) -> int:
    crc = 0
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return crc


def strkey(version: int, payload: bytes) -> str:
    body = bytes([version]) + payload
    return base64.b32encode(body + struct.pack("<H", crc16(body))).decode().rstrip("=")


def symbol(b64: str):
    raw = base64.b64decode(b64)
    if struct.unpack(">I", raw[:4])[0] != SCV_SYMBOL:
        return None
    n = struct.unpack(">I", raw[4:8])[0]
    return raw[8 : 8 + n].decode()


def address(b64: str):
    raw = base64.b64decode(b64)
    if struct.unpack(">I", raw[:4])[0] != SCV_ADDRESS:
        return None
    kind = struct.unpack(">I", raw[4:8])[0]
    if kind == 0:  # account: a PublicKey, itself typed
        return strkey(6 << 3, raw[12:44])
    if kind == 1:  # contract: a bare hash
        return strkey(2 << 3, raw[8:40])
    return None


def borrowers(lines, settled_before=None):
    """Accounts with a `borrow` event, oldest first, each once. With
    `settled_before`, leaves out accounts that borrowed at or after that
    ledger: their loans belong to the run that opened them for a while."""
    seen, last, events = [], {}, {}
    for line in lines:
        try:
            e = json.loads(line)
        except ValueError:
            continue
        events[e.get("id", "")] = e
    for _, e in sorted(events.items()):
        topics = e.get("topic") or []
        if len(topics) >= 3 and symbol(topics[0]) == "borrow":
            who = address(topics[2])
            if who and who not in seen:
                seen.append(who)
            if who:
                last[who] = max(last.get(who, 0), int(e.get("ledger", 0)))
    if settled_before is not None:
        seen = [w for w in seen if last[w] < settled_before]
    return seen


def repay(bid_d_tokens: int, d_rate: int) -> int:
    """USDC to send with a fill: the bid's debt plus 1% for interest that
    accrues before the call lands. Blend refunds whatever is over."""
    owed = -(-bid_d_tokens * d_rate // 10**12)
    return owed + owed // 100 + 1


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "borrowers":
        print(" ".join(borrowers(sys.stdin, int(sys.argv[2]) if len(sys.argv) > 2 else None)))
    elif cmd == "repay":
        print(repay(int(sys.argv[2]), int(sys.argv[3])))
    else:
        sys.exit(f"unknown command {cmd}")
