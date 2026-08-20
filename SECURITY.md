# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a vulnerability or include secrets, exploit details, or private infrastructure information in a discussion.

Use the repository's **Security** tab to create a private vulnerability report when private reporting is enabled. If that option is unavailable, open a minimal issue asking the maintainers for a private reporting channel and include no technical details.

Reports should include the affected version or commit, the smallest reproduction that can be shared safely, impact, and any suggested mitigation. Remove API keys, tokens, personal data, internal hostnames, and deployment paths before sending a report.

The maintainers will acknowledge a report when they can, assess the impact, coordinate a fix or mitigation, and publish disclosure details only when it is safe to do so.

## Scope

This policy covers the DeepSeek Harness source tree, published packages, and the maintained documentation in this repository. It does not provide support for third-party model providers, relay services, plugins, or deployment infrastructure; report those issues to their respective operators as well.

## Credential handling

Keep provider keys in the Harness credential store or an ignored environment file. Never commit keys to configuration, tests, fixtures, logs, issue reports, or pull requests. Rotate a credential immediately if it may have been exposed.
