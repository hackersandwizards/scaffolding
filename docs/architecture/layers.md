# Layers

```mermaid
graph LR
  L0["."]
  L1[".githooks"]
  L2["bin"]
  L3["catalog"]
  L4["config, lib"]
  L5["template"]
  L6["test"]
  L0 -->|2| L4
  L2 -->|4| L0
  L2 -->|138| L4
  L3 -->|6| L4
  L4 -->|2| L5
  L6 -->|5| L0
  L6 -->|1| L1
  L6 -->|1| L2
  L6 -->|29| L3
  L6 -->|142| L4
  L6 -->|11| L5
```

## config, lib

| Forbidden import | Message                                                                 |
| ---------------- | ----------------------------------------------------------------------- |
| `^(\.\./)+bin/`  | `Keep command entry points in bin. Put reusable code in lib or config.` |
