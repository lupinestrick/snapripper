# AI Architect consumes cross-module signals via read-only adapters

To improve **AI Architect** classification accuracy without introducing circular dependencies or leaking **Status Tag** state, cross-module signals (**Topic Tag** priors, **Scheme Quality** warnings, and optional **Rule Engine** hints) are fed exclusively through read-only adapters rather than direct internal coupling. **Scheme Quality** diagnostics, including local 0-token **Topic Tag** dispersion checks, are injected on-demand into refinement turns rather than triggering automatic extra AI retries. Deterministic **Rule Engine** matches are excluded from **AI Architect** prompts by default, and when explicitly enabled by the user, they are injected only as read-only soft priors rather than hard overrides.

## Considered Options

- **Direct module coupling and shared mutable state**: Rejected because it breaks **Status Tag** isolation and makes independent testing and evolution brittle.
- **Unconditional Rule Engine injection or hard overrides**: Rejected because deterministic user rules can conflict with AI-driven semantic classification; making it opt-in and soft preserves flexibility.
- **Automatic AI retry on every quality warning**: Rejected in favor of on-demand refinement injection to avoid unnecessary token spend.
