"""Packs the .jamo libraries in this folder into src/libraries.cpp, so jamo.exe carries them, and into compiler/libraries_data.jamo
for the compiler written in Jamo. Run it after changing a library."""
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "src" / "libraries.cpp"
JAMO_OUT = HERE.parent / "compiler" / "libraries_data.jamo"
END = ")JAMOLIBRARY"


def library_texts():
    return [(library.name, library.read_text(encoding="utf-8").replace("\r\n", "\n")) for library in sorted(HERE.glob("*.jamo"))]


# Each top-level function a library makes, and the first library (by name) that makes it, so an error can say
# "sqrt is in math.jamo" when a program forgets the use line
FIRST_CHOICE = ["math.jamo", "text.jamo", "list.jamo", "dict.jamo", "files.jamo", "time.jamo"]


def library_functions():
    found = {}
    # The plain libraries win: sqrt is also in gfx.jamo, but math.jamo is the one to suggest
    for name, text in sorted(library_texts(), key=lambda item: (item[0] not in FIRST_CHOICE, item[0])):
        for match in re.finditer(r'^(?:extern "[^"]*" )?func ([a-z_][a-z0-9_]*)\s*[(<]', text, re.MULTILINE):
            found.setdefault(match.group(1), name)
    return sorted(found.items())


def make_source():
    parts = []
    for name, text in library_texts():
        assert END not in text, f"{name} can't hold {END}"
        parts.append(f'    if (name == "{name}") return R"JAMOLIBRARY({text}{END}";\n')
    table = "".join(f'        {{"{function}", "{library}"}},\n' for function, library in library_functions())
    return ("// Made by libraries/embed.py from the .jamo files in libraries. Change those, not this.\n"
            '#include "libraries.hpp"\n\n#include <map>\n\n'
            "const char* builtin_library(const std::string& name) {\n" + "".join(parts) + "    return nullptr;\n}\n\n"
            "std::vector<std::string> builtin_library_names() {\n    return {" + ", ".join(f'"{name}"' for name, _ in library_texts()) + "};\n}\n\n"
            "std::string library_with_function(const std::string& name) {\n"
            "    static const std::map<std::string, std::string> places = {\n" + table + "    };\n"
            "    const auto found = places.find(name);\n"
            '    return found == places.end() ? "" : found->second;\n}\n')


def jamo_text(text):
    out = []
    for letter in text:
        if letter == "\\":
            out.append("\\\\")
        elif letter == '"':
            out.append('\\"')
        elif letter == "\n":
            out.append("\\n")
        elif letter == "\r":
            out.append("\\r")
        elif letter == "\t":
            out.append("\\t")
        else:
            assert ord(letter) >= 32, "libraries can't hold other control characters"
            out.append(letter)
    return "".join(out)


def make_jamo_source():
    lines = ["# Made by libraries/embed.py from the .jamo files in libraries. Change those, not this.", "",
             "# The source of a built-in library, or nothing when there's none by that name", "func builtin_library(name: string): string", "    match name"]
    for name, text in library_texts():
        lines.append(f'        case "{name}"')
        lines.append(f'            return "{jamo_text(text)}"')
    lines += ["    end", '    return ""', "end", ""]
    lines += ["# The names of the built-in libraries, in order", "func builtin_library_names(): [string]",
              "    return [" + ", ".join(f'"{name}"' for name, _ in library_texts()) + "]", "end", ""]
    lines += ["# The built-in library that makes a function with this name, or nothing", "func library_with_function(name: string): string",
              "    match name"]
    for function, library in library_functions():
        lines.append(f'        case "{function}"')
        lines.append(f'            return "{library}"')
    lines += ["    end", '    return ""', "end", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    OUT.write_text(make_source(), encoding="utf-8", newline="\n")
    JAMO_OUT.write_text(make_jamo_source(), encoding="utf-8", newline="\n")
    print(f"wrote {OUT} and {JAMO_OUT}")
