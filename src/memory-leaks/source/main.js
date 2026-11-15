import "lobster-vis/dist/js/lib/standard.js";
import { Exercise, Project } from "lobster-vis/dist/js/core/Project.js";
import { makeExerciseSpecification } from "lobster-vis/dist/js/exercises.js";
import { MemoryLeakOutlet } from "./memory-leak-outlet.js";
import { createExerciseOutlet } from "./exercise-outlet.js";
import { MEMORY_LEAK_EXERCISES } from "./exercises.js";

$(() => {
  const firstExercise = MEMORY_LEAK_EXERCISES[0];
  const project = new Project("Memory Leak Fix-It", undefined, [{
    name: "main.cpp",
    code: firstExercise.code,
    isTranslationUnit: true
  }], new Exercise(makeExerciseSpecification({
    starterCode: firstExercise.code
  })));
  $(".lobster-lobster").empty().append(createExerciseOutlet("1"));
  new MemoryLeakOutlet($(".lobster-lobster"), project);
});
