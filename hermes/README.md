# Qiksy Bridge for Hermes

Gives Hermes the Chrome you already have open: your profile, your logins, your tabs. Hermes can
read a page as an accessibility tree, fill a whole form in one call, click, take a screenshot of a
page or one element, and read console errors and failed requests with the server's response body.
No second browser, no re-login, no debugging port.

This is an Agent Plugins v1 package: one stdio MCP server (`qiksy-mcp`, MIT, source in this
repository) plus one skill that teaches the agent the tools.

## Setup

1. Install **Qiksy Bridge** from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/jcnbcbpndahhblhobhjjkhafmbkleoem)
   (free, no account).
2. In the extension popup, turn on **Agent bridge (MCP)** and press **Generate** to get a token.
3. Put the token in your Hermes profile: `QIKSY_MCP_TOKEN=<token>` in `~/.hermes/.env`.
4. `hermes plugins install qiksy-bridge`, then start a new session.

Until you switch on **Agent control** in the popup (one confirmation), the agent can only read.

## What it does on your machine

- **Runs a local process.** Hermes starts `npx -y qiksy-mcp@<pinned version>`, which downloads that
  exact version from npm the first time. It is the same code as this repository at the pinned
  commit.
- **Listens on 127.0.0.1:7333 only.** The extension connects to it over a local WebSocket. Nothing
  is reachable from the network, and a connection without the matching token is refused.
- **Reads and acts in your real browser.** With Agent control on, the agent clicks, types, submits
  and navigates in your signed-in tabs. It acts for real: point it at test environments when the
  action matters.
- **Runs a few OS commands.** `lsof`/`ps` (`netstat`/`tasklist` on Windows) to name the process
  already holding port 7333. Only when the agent calls the real-input tools (`qa_real_mouse`,
  `qa_real_keys`, for pages that ignore synthetic events): `osascript` on macOS, PowerShell on
  Windows, `xdotool` on Linux. These move the real pointer and keyboard for a moment.
- **Writes local files under `~/.qiksy/`.** Its own trusted-token list (`bridge-tokens.json`, mode
  0600), and, when asked, screenshots, reports and saved form recipes (or a path you give).
- **No telemetry, no third-party calls.** The server talks only to the extension on this machine.
- **The token** comes from the environment (`QIKSY_MCP_TOKEN`). The plugin never reads browser
  profiles, keychains or other tools' credentials.

## Links

- Product page: https://qiksy.app/qa-copilot/
- Full tool reference: `README.md` at the repository root
- Issues: https://github.com/lesnyak-cyber/qiksy-mcp/issues
