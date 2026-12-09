// Adds matchers such as toBeInTheDocument() to expect().
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup(); // remove what the test rendered
  vi.unstubAllGlobals(); // put the real fetch back
});