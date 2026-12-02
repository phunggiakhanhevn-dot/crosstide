# CrossTide Telegram command list (sketch)

Nothing in this file is a live bot. No messages are sent. A later bot, if the owner creates one in BotFather, will read `TELEGRAM_BOT_TOKEN` from a local gitignored `.env` on the machine. Never paste that token, a seed phrase, or a private key into chat.

| Command | What it should do |
|---------|-------------------|
| `/start` | Introduce CrossTide, the read-only rule, and the disclaimer. No keys, no orders. |
| `/status` | Latest snapshot time, venue health, and marks for SOL, ETH, and BTC. |
| `/carry` | Compare Jupiter hourly borrow with Velocity/Drift hourly funding, plus the 24×365 APR view. |
| `/alerts` | Print the current dry-run crowding and utilization alerts. |
| `/venues` | Show which public APIs are live, on a fallback, on a cached sample, or down. |
| `/help` | List these commands and remind the user that nothing is sent until a local bot token exists. |

Day 3 in the plan is when this list can become a local bot. Not before a token exists on the machine.
