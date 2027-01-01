# HAR-2 saved action discovery and start

## Execution Strategy
Sequential, one agent. Base 62aa869. Keep the Desktop PTY as the only action runner.

1. Add strict list, execution observations and start to v1, CLI and MCP. Test compiled clients.
2. Gate by project and scope, always ask once, watch EOF, reserve before dispatch. Test denial, replay and abandonment.
3. Resolve saved custom actions and complete groups. Recheck settings, checkout, lifecycle and busy aliases at spawn. Test with synthetic Desktop data and actual shell markers.
4. Run the full local gate. Leave exact-head security review and CI for parent review.

No remote terminal control or descendant guarantees. Main risks are approval races and ambiguous ownership.
