# Jamo speed test

Best of 5 runs after a warm-up, in seconds. Made by `python bench/run_bench.py`.
Every program prints the same answer in each language, and the script checks that.

| Program | Jamo | C (gcc -O2) | Python | Jamo vs Python |
|---|---|---|---|---|
| Recursion (fib 35) | 0.044 | 0.013 | 0.896 | 21x faster |
| Loops (100 million) | 0.046 | 0.056 | 5.171 | 113x faster |
| Array math (20 million) | 0.037 | 0.008 | 2.403 | 65x faster |
| Game particles (5,000 x 1,000) | 0.033 | 0.011 | 0.945 | 29x faster |
| Text joining (3 million) | 0.141 | 0.193 | 0.596 | 4x faster |

Python 3.13.16. Times depend on the PC, so compare the columns, not the numbers.
