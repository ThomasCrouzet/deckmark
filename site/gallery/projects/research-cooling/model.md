# Model

The rate of cooling is proportional to the difference between the tea and the room:

$$
\frac{dT}{dt} = -k\,(T - T_r)
$$

With a start temperature $T_0$, the solution is:

$$
T(t) = T_r + (T_0 - T_r)\,e^{-kt}
$$

Solve for the time to reach a temperature $T$:

$$
t = \frac{1}{k}\,\ln\frac{T_0 - T_r}{T - T_r}
$$

## From readings to an answer

```mermaid
flowchart LR
  A[Readings] --> B[Subtract room temperature]
  B --> C[Take the logarithm]
  C --> D[Slope gives k]
  D --> E[Calculate the time]
```

The sample uses $k = 0.035\ \text{min}^{-1}$. The numbers are in [[results|Results]],
and the procedure is in [[method|Method]].
