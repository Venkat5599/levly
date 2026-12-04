# Plans and design reviews

Levly was specified before it was built. The spec went through two rounds of review by separate
reviewer agents, each reading the document cold, and the build followed the revised spec. The
files stay where they were written; this page is the index.

## The plan

| File | What it is |
| --- | --- |
| [`docs/designs/levly.md`](../designs/levly.md) | The specification: problem, goals, user journeys, contract rules, agent protocol, ENS records, risks, file-by-file implementation plan and verification plan. Its `## Revision 3 decisions` section answers the second review round and overrides earlier text where they conflict |
| [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) | The system as built, derived from the spec |

## Round 1 reviews (spec revision 1 to revision 2)

| File | Focus |
| --- | --- |
| [`zoom_out.md`](../designs/reviews/zoom_out.md) | Does the mechanism solve the stated problem; what a skeptical architect would cut |
| [`inventive_catalyst.md`](../designs/reviews/inventive_catalyst.md) | Stronger variants of the mechanism and what makes it new |
| [`comprehension.md`](../designs/reviews/comprehension.md) | Can a reader with no context explain the design back |
| [`structural.md`](../designs/reviews/structural.md) | Section structure and completeness against a spec template |
| [`design_critic.md`](../designs/reviews/design_critic.md) | Gaps, contradictions and attack cases in the feature design |
| [`style.md`](../designs/reviews/style.md) | Wording, terms and consistency |
| [`implementation_readiness.md`](../designs/reviews/implementation_readiness.md) | Can the implementation plan be built without further decisions |
| [`codebase_details.md`](../designs/reviews/codebase_details.md) | File paths and boundaries in the plan against the repository |
| [Round 1 report](../designs/reviews/goldfish_review_report.md) | Round 1 summary: every finding and how it was resolved |

## Round 2 reviews (revision 2 to revision 3)

| File | Focus |
| --- | --- |
| [`round2_design_critic.md`](../designs/reviews/round2_design_critic.md) | Second attack pass; led to deferred finder fees, `releaseAt` with `POST_GRACE`, point deduplication and the core fee check |
| [`round2_implementation_readiness.md`](../designs/reviews/round2_implementation_readiness.md) | Second readiness pass; led to the SDK, agent and console interfaces in Revision 3 |

Some reviews cite research notes under `docs/research/`, which are kept out of the repository.
