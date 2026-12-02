# nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/laowu199377/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/laowu199377/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver written from scratch in plain JavaScript: an exact forward/backward dynamic-programming line solver, constraint propagation to a fixed point, exhaustive single-cell probing, and depth-first search that branches on a whole line's completions (falling back to a single cell). It answers all ten puzzles of a set in one run, inside the 60-second wall budget, and it is fully deterministic — no clock, no randomness, every search cut is a count of line solves, so two runs write the same bytes. On the published practice set it solves 6 of 10 puzzles for 600,000 points, clearly above the house baseline line-guess 1.0.0 at 200,000; the four 60–70 puzzles stay unsolved, as they sit in the regime where line solving and probing leave ~99% of the cells unknown, and the solver fails fast on them by design instead of burning the run.

## Run it

```sh
node main.ts
```

It reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for each instance, creating the output directories itself. For a local run, point it at the kit's practice set:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=golden-panda-13-3529&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
