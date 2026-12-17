import { loop, match, run, series } from "xmachina"

type Outcome = "passed" | "flaky" | "revise" | "abort"

export const nested = series(s =>
  s
    .step(
      "draft",
      run(() => "first draft"),
    )
    .step(
      "revision",
      loop(
        "current",
        {
          initial: ctx => ctx.draft,
          maxIterations: 3,
        },
        current =>
          current
            .step(
              "validation",
              loop(
                "attempt",
                {
                  initial: () => 0,
                  maxIterations: 5,
                },
                attempt =>
                  attempt
                    .step(
                      "status",
                      run((ctx): Outcome =>
                        ctx.current.length > ctx.attempt ? "passed" : "flaky",
                      ),
                    )
                    .return(
                      match(ctx => ctx.status, {
                        passed: attempt.break(),
                        flaky: attempt.continue(ctx => ctx.attempt + 1),
                        revise: current.continue(ctx => ctx.current.trim()),
                        abort: current.break(() => false),
                      }),
                    ),
              ),
            )
            .return(current.break(ctx => ctx.current + ctx.validation.toFixed())),
      ),
    )
    .step(
      "report",
      run(ctx => String(ctx.revision)),
    ),
)
