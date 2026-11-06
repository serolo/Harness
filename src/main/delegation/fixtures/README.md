# Worker delegation benchmark fixtures

These deterministic fixtures exercise routing shape and coordinator-context shunting without calling
or authenticating a real vendor CLI. Ratios compare source/generated body bytes kept outside the
coordinator with the concise worker result that returns through MCP; they are not provider token or
cost measurements.

Measured on the fixture payloads in `benchmark-cases.json`:

| Scenario | Coordinator result | Measured body-byte shunting |
| --- | --- | ---: |
| Small targeted read | Direct; no worker call | Not applicable |
| One large file | Concise summary only | 99.6% |
| Two large files | Concise summary only | 99.5% |
| Generated test | Metadata only; reference and output bodies stay out | 100% |

The figures are fixture-specific evidence, not a promise of Spotify's reported result. Real Gemini and
Kimi smoke tests remain opt-in because Harness neither installs nor authenticates those CLIs.
