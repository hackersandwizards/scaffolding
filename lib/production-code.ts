import { basename } from "node:path";
import { TEST } from "./repo.ts";

export const javaScriptOrTypeScript = /\.(?:[cm]?[jt]s|[jt]sx)$/;
export const oxlintSource = /\.(?:[cm]?[jt]s|[jt]sx|astro)$/;

const production = (path: string) =>
  !TEST.test(path) &&
  !/(?:\.d\.[cm]?ts$|\.min\.|\.stories\.)/.test(basename(path)) &&
  !/(?:^|\/)(?:dist|vendor|node_modules|public)\//.test(path);

export const productionCode = (path: string) =>
  javaScriptOrTypeScript.test(path) && production(path);

/** Production sources of the languages whose functions jscpd compares by structure. It leaves out
 * the test names of each language, such as `cart_spec.rb` and `CartTests.cs`. */
export const comparedSource = (path: string) =>
  /\.(?:[cm]?[jt]s|[jt]sx|astro|vue|svelte|py|rb|go|rs|java|kts?|scala|cs|c|h|cc|hh|cpp|hpp|cxx|hxx|php|swift|clj[cs]?)$/.test(
    path,
  ) &&
  !/(?:(?:_test|_spec|Tests?)\.[^./]+|(?:^|\/)test_[^/]+\.py)$/.test(path) &&
  production(path);
