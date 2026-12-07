# Security policy

net-guard is a security control, so a way around it is a vulnerability even when the code does what
the README says.

## Reporting

Please report vulnerabilities privately through GitHub: the **Security** tab of this repository,
**Report a vulnerability** (a private security advisory). Do not open a public issue or pull request
for something that lets a request reach a non-public address, leaks data across origins, or stalls
the process.

A useful report says which version, which entry point (agent, connector, dispatcher, safe `fetch`,
`http2.connect`, `CONNECT` agents, or a check function), the URL or DNS answer that gets through,
and what reached the internal side. A reproduction in the style of `repro/ssrf-compare` (a vector in
`vectors.mjs`) is the fastest way to show it.

## What to expect

- An acknowledgement within 7 days.
- A fix, or an explanation of why the behaviour is intended, within 30 days of the acknowledgement;
  a documented limit in "Guarantees and limits" of the README is not a vulnerability unless the
  report shows the documentation is wrong.
- A release with a CHANGELOG entry that credits the reporter, unless they ask not to be named, and a
  published advisory once the fixed version is on npm.

## Supported versions

Only the latest release on npm gets fixes. The package is pre-1.0, so a fix may come in a minor
version that changes the API; such a version has a **Migration** section in the CHANGELOG.
