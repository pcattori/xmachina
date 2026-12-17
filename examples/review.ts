import { z } from "zod"
import { ask, loop, match, parallel, run, series } from "xmachina"

const Review = z.object({ verdict: z.enum(["approved", "rejected"]), notes: z.string() })

export const review = series(s =>
  s
    .step(
      "diff",
      run(async () => "example diff"),
    )
    .step(
      "checks",
      parallel({
        security: ask(ctx => `Audit this patch: ${ctx.diff}`),
        tests: run(ctx => ({ passed: ctx.diff.length > 0 })),
      }),
    )
    .step(
      "revision",
      loop(
        "draft",
        {
          initial: ctx => ctx.diff,
          maxIterations: 3,
        },
        draft =>
          draft
            .step(
              "review",
              ask(
                Review,
                ctx =>
                  `Review ${ctx.draft}. Security: ${ctx.checks.security}. Tests passed: ${ctx.checks.tests.passed}`,
              ),
            )
            .return(
              match(ctx => ctx.review.verdict, {
                approved: draft.break(ctx => ({ patch: ctx.draft, notes: ctx.review.notes })),
                rejected: series(s =>
                  s
                    .step(
                      "patch",
                      ask(ctx => `Revise ${ctx.draft} using ${ctx.review.notes}`),
                    )
                    .return(draft.continue(ctx => ctx.patch)),
                ),
              }),
            ),
      ),
    )
    .step(
      "publish",
      run(ctx => ctx.revision.patch.toUpperCase()),
    ),
)
