// Brains decide the agent's next line. The scripted one asks the planned questions in order
// and does not understand answers; it exists to prove the phone plumbing before a model is wired in.
import { planQuestions } from "./planner";
import type { Brain } from "./relay";
import type { Fact, RenterProfile } from "./types";

export function scriptedBrain(profile: RenterProfile, learned: Fact[] = []): Brain {
  const questions = planQuestions(profile, learned).map(q => q.text);
  let i = 0;
  return async () => i < questions.length
    ? { text: questions[i++] }
    : { text: "Thank you, that is very helpful. I will pass all of this on to them. Goodbye.", done: true };
}
