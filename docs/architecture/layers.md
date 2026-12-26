# Layers

```mermaid
graph LR
  L0["."]
  L1["bin"]
  L2["catalog"]
  L3["config, lib"]
  L4["template"]
  L5["test"]
  L0 -->|2| L3
  L1 -->|4| L0
  L1 -->|146| L3
  L2 -->|6| L3
  L3 -->|2| L4
  L5 -->|5| L0
  L5 -->|1| L1
  L5 -->|29| L2
  L5 -->|150| L3
  L5 -->|13| L4
```

## config, lib

| Forbidden import | Message                                                                 |
| ---------------- | ----------------------------------------------------------------------- |
| `^(\.\./)+bin/`  | `Keep command entry points in bin. Put reusable code in lib or config.` |
