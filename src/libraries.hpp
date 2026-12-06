// Libraries: the .jamo libraries built into jamo.exe, like window.jamo.
#pragma once

#include <string>
#include <vector>

// The library's source, or nullptr if there's no built-in library with that name
const char* builtin_library(const std::string& name);

// The built-in library that makes a top-level function with this name, like math.jamo for sqrt, or ""
std::string library_with_function(const std::string& name);

// The names of the built-in libraries, in order, like math.jamo
std::vector<std::string> builtin_library_names();
