---
name: edge-b
description: "Full-ish agent used to exercise unknown permissions and both mcp_tools shapes."
mode: all
reasoning_effort: high
temperature: 0.5
permission:
  read: allow
  edit: deny
  bash:
    "git *": allow
  mystery_tool: allow
  another_mystery: deny
  task:
    "*": deny
    apollo: allow
mcp_tools:
  pantheon-resources: all
  pantheon-memory:
    - memory_search
    - memory_recall
skills:
  - tdd-with-agents
---

# Edge B

Delegation call: `task(...)` must be renamed by the closed table, and the tool
token `execute` must map to the shell tool. Prose uses of task and execute stay.
