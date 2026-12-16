"""Canonical receipt/2 bytes; legacy payloads are never re-serialized."""
import hashlib
import json


def _check(value):
    if value is None or isinstance(value, (str, bool)):
        return
    if isinstance(value, dict) and all(isinstance(key, str) for key in value):
        for item in value.values():
            _check(item)
    elif isinstance(value, list):
        for item in value:
            _check(item)
    else:
        raise ValueError("Receipt values must be strings, booleans, nulls, objects or arrays")


def canonical_bytes(payload):
    if not isinstance(payload, dict):
        raise ValueError("Receipt payload must be an object")
    _check(payload)
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def digest(payload_bytes):
    return hashlib.sha256(payload_bytes).hexdigest()
