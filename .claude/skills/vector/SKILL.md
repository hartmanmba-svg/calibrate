---
name: vector
description: Map a non-coding workflow before handing it to an agent, using Matt Pocock's six VECTOR questions. Use when the user wants to delegate non-coding work.
---

Ask one question at a time, in this order. Offer a recommended answer. Look facts up yourself; leave choices to the user.

1. **Verification**: how will we know the work was done, and done right? Who can check it, in how long?
2. **Existing process**: what happens today, step by step, and who does each step?
3. **Context**: what must the agent read or know? Where does it live? Any data it must not see?
4. **Trust**: which steps may it do alone, which only draft, which never?
5. **Order**: what is the new human and agent turn order?
6. **Remember**: what carries into the next run, and where is it written?

If question 1 has no checkable answer, say so and do not delegate that step yet.

Write a map of at most one page: Done means / Steps (owner: agent, human, agent drafts then human approves) / Context / Never / Memory / First trial run. Save to `docs/workflows/<name>.md` unless told otherwise. Settled choices about the workflow go to /decide.
