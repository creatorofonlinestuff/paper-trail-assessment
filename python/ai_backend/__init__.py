"""Papertrail AI integration backend.

Philosophy: *smart by design, not by vibes.*

1. Deterministic policy decides first (ethics, redaction, retention, routing).
2. AI explains or generates second, inside those guardrails.
3. Every stored request is encrypted with a key and envelope that are separate
   from the exam delivery vault.
"""

__version__ = "1.0.0"
