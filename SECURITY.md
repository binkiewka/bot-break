# Security

Do not post credentials, tokens or exploitable vulnerability details in public issues.

Once hosted on GitHub, use the repository's **Security → Report a vulnerability** flow if private vulnerability reporting is enabled. Otherwise contact the repository owner privately before sharing details. No private reporting endpoint is configured by this local repository preparation.

Test potentially disruptive findings only against an isolated instance you control. The game is a single-process, in-memory service; restarts reset rooms. Application payload/rate/backpressure bounds are documented in [docs/HARDENING.md](docs/HARDENING.md), not a promise of resistance to arbitrary internet-scale abuse.
