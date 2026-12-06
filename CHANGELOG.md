# Changelog

What changed in each version of Jamo.

## 0.11.0

- **Run errors show the code.** When a program run with `jamo run` stops with an error, like going past the end of an array, the line of code that did it now shows right under the message, the way build errors do. The `.exe` stays the same size, because only `jamo run` looks up the code.
- **More hints in error messages:**
  - A missing `main` when a function is called something close, like `mian`, says "This function is called mian. Did you mean main?"
  - `use "maths.jamo"` asks "Did you mean math.jamo?"
  - Using a field a struct doesn't have lists the ones it does have, like "Player has x, y and speed."

  The playground gives the same messages.

## 0.10.0

- **Clearer error messages.** More mistakes now come with a line that says how to fix them:
  - `if a = 1` says to use `==` to compare.
  - `{` and `}` say that a block ends with `end`.
  - `else if` says to write `elif`.
  - `func main():` says to add a type after the `:` or take it away.
  - A typo of a built-in function, like `prnt`, asks "Did you mean print?".
  - Names from other languages, like `length`, `str` and `println`, get the Jamo name.
  - Calling `sqrt` without `use "math.jamo"` says which library has it.
  - Giving a function the wrong number of inputs shows how it's made, like `add(a: int, b: int)`.
  - A value of the wrong type says how to convert it, like `5.0` for a float or `string(x)` for text.

  The playground gives the same messages.
- **Neon Drift.** A new 3D example game. Fly down an endless neon tunnel, dash through walls, and build combos by flying close past them. Spend crystals on upgrades in the hangar. It runs as an `.exe` and in the playground.
- **A games page.** [jamolang.online/games](https://jamolang.online/games) has the example games to play in your browser, and games people made and shared with the new "Share a game" form on GitHub.

## 0.9.0

- **Jamo in your browser, with games.** [jamolang.online/playground](https://jamolang.online/playground) runs Jamo with nothing to install: an editor that marks mistakes as you type, examples, share links, and saved files. Windows, 2D and 3D drawing, sound and gamepads work there too, so `gfx`, `sprite`, `particles`, `ui`, `g3d`, `sound` and `gamepad` programs open their window right in the page. The Examples menu has Breakout, Snake, Sky Hopper, Star Guard, Beat Run and more. It's all of Jamo's checker and runner rewritten in JavaScript, and it gives the same output and errors as `jamo.exe` on 369 test programs. The code is in `playground/web`.
- **Run buttons in the guide.** Every whole program in the guide on jamolang.online that the playground can run has a Run button that opens it there.
- **Headers and any method for web requests.** `net.request_with(method, url, body, headers)` sends PUT, PATCH, DELETE or anything else, with headers of your own like `"Content-Type: application/json"`; `start_with` does the same in the background. `start_net_named("My Game")` sets the User-Agent servers see. A header with a line break or no `:` is an error, so outside text can't add headers. Guide section 18.

## 0.8.0

- **Faster divisibility checks.** `if n % 3 == 0` (and `!=`, in `if`, `elif` and `while`, for any whole-number divisor of 2 or more) now checks with one multiply and a compare instead of working out the remainder. The loop benchmark went from 0.066 s to 0.046 s, now faster than C at -O2.
- **Tasks: several jobs at once.** `tasks.jamo` has `spawn(func() => ...)` to start a task, and `next_turn()`, `wait_seconds(...)`, `wait_until(...)` and `wait_all()` to let others run. They take turns on one processor core, so there's nothing to lock, and while every task waits the program sleeps without using the processor. Each task has its own stack (a Windows fiber), the memory cleaner looks through every waiting task's stack, and each keeps its own `try` and line numbers for errors. Guide section 34.
- **A package list.** `jamo packages` shows the libraries in the list at [jamolang/packages](https://github.com/jamolang/packages), `jamo packages game` searches it, and `jamo get tween` downloads one by name (a close miss gets "Did you mean...?"). The list is a file on GitHub, so there's no server, and anyone can add a library with a pull request. The first package is `tween`: easing curves and tweens for smooth movement in games.
- **Enum members can carry values.** `CIRCLE(radius: float)` in an enum makes `Shape.CIRCLE(2.0)`, and `case Shape.CIRCLE(r)` in a `match` takes the radius out into `r` (`_` skips one). Each member carries its own things, a member can carry the enum it's in for trees, and these enums can have functions like structs. `print` shows `Shape.CIRCLE(2.0)`, and the debugger and VS Code know them too.
- A struct or enum from a file used with `as` printed as `Box (in geo.jamo){size: 2}`. It now prints as `Box{size: 2}`.
- The debugger looks inside structs and arrays as deep as you like: in VS Code, click the arrow by one in the Variables panel to open it, and hover or type `hero.pos.x` or `items[2]` in the Debug Console. In `jamo debug`, `p hero.pos.x` and `p items[2]` work, and `p` on a struct or array lists what's inside it.
- Inside a function written in place, the debugger also shows the variables it uses from around it.
- VS Code: **Find All References** (Shift+F12) and **Rename Symbol** (F2) for functions, structs, fields, methods, enum members, constants and variables, across every file of a program, including through `use ... as`. A local is only looked for in its own function, and text in quotes and comments is left alone. Renaming won't go ahead when two structs share the field or method name and it can't tell them apart, and says why.
- The debugger stops on a crash: on the crashing line, with the calls and variables as they were, before the error is shown. VS Code shows it as an exception with the message. Crashes a `try` catches don't stop it.
- A function written straight into a variable, a struct field or an assignment, like `var jump = func(...)`, shows by that name in the debugger, `--trace` and a run error's list of calls, where it used to show as `(lambda 1)`.

## 0.7.0

- **A debugger.** `jamo debug game.jamo` stops at breakpoints, steps line by line, into calls and out of them, and shows the calls the program is in and every variable, including what's inside structs, arrays and enums. In VS Code, click by a line number and press F5 for the same thing with the variables panel and step buttons. A program built with `--debug` runs a little slower, only while debugging.
- A file used with `as` owns its structs and enums too, so two files can each have an `Enemy`. Other files write `foes.Enemy` as a type, `foes.Enemy{hp: 3}` to make one, and `foes.Mood.CALM`.

## 0.6.0

- `jamo doc file.jamo` writes a web page of every function, struct, interface, enum and constant in the program's own files, with the `#` comments above them, code examples shown as code, and a search box. `private` things are left out. `jamo doc gfx.jamo` makes one for any built-in library.
- **Interfaces.** `interface Drawable` lists the functions a struct needs, and any struct that has them can go wherever a `Drawable` is wanted, like a `[Drawable]` holding enemies, coins and bullets together. Nothing extra to write in the struct. A struct that's missing one gets an error naming the function and the type it needs.
- `use "enemies.jamo" as foes` gives a file its own names: its functions, constants and variables are reached as `foes.spawn()` and `foes.MAX`, so two files can each have a `spawn` and a `MAX`. A name you forgot the `foes.` on gets "Did you mean foes.MAX?".
- `private` before a function, method, constant or variable outside functions keeps it to its own file. Another file that uses it gets a clear error naming the file it belongs to.
- `jamo test` runs the `test_` functions in every file whose name ends in `_test.jamo`, in the folder and the folders inside it. Each test runs as its own program in its file's folder, so one that crashes can't stop the rest, and a failed test shows what it printed and the line where it went wrong. `test.jamo` has `expect`, `expect_equal`, `expect_text` and `expect_near` for them.
- A function written inside another with `func name(...)` shows by its own name in `--trace` and in a run error's list of calls, where it used to show as `(lambda 1)`.

## 0.5.0

- **Star Guard** (`examples/star_guard.jamo`): an arena shooter against waves of three kinds of drone, with keyboard and mouse or a controller. It uses sprites drawn from text, particles, functions made in place for how each drone moves, `try` for the saved best score, and `fixed` and `commas`. Checked with a bot over 32 runs: standing still lasts about 5 waves, dodging about 10. Drones never appear right next to the ship.
- `jamo run --trace file.jamo` shows each of the program's own functions as it starts, indented by how deep the calls go, to follow what a program does. Library functions are left out.
- `maybe.jamo`: `Maybe<T>` for a value that might not be there (`some`, `none<T>()`, `has`, `get`, `or_else`), `find_first(items, keep)`, and `Pair` and `Triple` with `pair(a, b)` and `triple(a, b, c)` for giving back more than one thing.
- `gamepad.jamo`: Xbox-style controllers through Windows' XInput, for up to 4 players. Buttons held, pressed and released, sticks from -1.0 to 1.0 with a dead zone, triggers, and rumble. A controller that isn't plugged in reads as nothing pressed.
- `text.jamo`: `fixed(number, places)` writes a float with exactly that many decimals, rounding halves up the way you'd do by hand (`fixed(2.5, 0)` is `3`), and `commas(1234567)` gives `1,234,567`. Checked on 400 numbers.
- `particles.jamo`: sparks, explosions, smoke and trails. `burst` sends particles every way, `spray` sends them one way, and each one moves, falls with `gravity`, slows with `drag`, and fades and shrinks as it gets old.
- `jamo fmt file.jamo` tidies a program: 4 spaces for each block and each line that carries on, no spaces at line ends, and one line ending at the end of the file. It never moves a line, and the tidied program builds to the very same `.exe`. Checked on every example, library and test.
- `sprite.jamo`: sprite sheets cut into frames, animations that loop or play once, and drawing frames scaled, mirrored or turned. `gfx.jamo` gains `load_pixel_image` (sharp pixels), `image_from_text` (pixel art written in code, no picture file needed), `image_part`, `image_part_turned` and `image_turned`.
- Functions written in place can have a whole block: leave out `=>`, write lines, then `end`. Functions can go inside functions too, by name, with `=>` or a block, and keep copies of the variables around them. Changing a copied variable inside one is a clear error. Guide section 29.

## 0.4.0

### New in the language

- **Functions written in place (closures).** `func(x: int): int => x * 2` makes a function right where it's needed. It can use the variables around it, keeping a copy of each value from when it was made, and one can sit inside another. The answer's type can be left out. Guide section 29.
- **Call any value that holds a function** straight away, like `steps[1](2)` or `make_adder(5)(1)`.

### Text in any language

- Printing to a console window shows accented, Greek, Cyrillic, Chinese and Japanese letters right, where they used to come out garbled. Typing them into `input()` works too. Files and pipes still get exactly the same UTF-8 bytes as before.

### Friendlier with Windows

- Every `.exe` Jamo writes now has the PE checksum that normal Windows programs have. Without it, Windows Defender's machine learning started mistaking freshly built Jamo programs, and `jamo.exe` itself, for malware. With it, they scan clean.

### Clearer errors

- Calling something that isn't a function says what it is: `n is an int, not a function, so it can't be called.`

### Checked

- 671 tests pass, including a real hidden console read back letter by letter, and Windows' own checksum check on every kind of `.exe`.
- Bugs planted on purpose in a copy of the compiler: 8 of 9 for closures were caught. The ninth, a block 7 bytes too small, can't change what a program does, since memory blocks round up to 16 bytes.
- The random-program and broken-program fuzzers found no problems.

## 0.3.0

### New in the language

- **`try` and `catch`.** A run error, or your own `fail`, inside a `try` jumps to its `catch` instead of stopping the program, even from deep inside functions it calls. The name after `catch` holds the error's words. `return`, `break` and `continue` work inside both parts. Guide section 28.
- **Function values.** A function's name is a value of type like `func(int, int): bool`. It can go in variables, arrays, struct fields and inputs, and be called with `( )`. A struct field holding a function is called like a method, as in `button.on_click(3)`. Generics work them out too. Guide section 29.
- `try` and `catch` are new keywords, so they can't be names any more.

### New in the libraries

- **`list.jamo`:** `sort_with`, `filtered` and `mapped` take a function of your own. `sort_by`, `sort_by_float` and `sort_by_text` sort any array by a key you give each item, and `sort_floats` sorts floats. Equal items keep their order in every sort.
- **`text.jamo`:** `upper` and `lower` change accented, Greek and Cyrillic letters too. `letter_count`, `letters` and `reverse_letters` work with whole letters instead of bytes, and `term.jamo` pads and lines up tables by letters.
- **`sound.jamo`:** `silence(seconds)` and `clip.mix(other, at, volume)` build songs and longer sounds from notes, to the exact sample.

### New commands and tools

- **`jamo get someone/project`** downloads a library someone shared on GitHub into `packages/project`. It takes the files the project's `jamo-package.txt` lists, or `project.jamo` alone. It refuses file names that could leave its folder, and saves nothing unless every file downloads. Guide section 24.
- **Jamo Playground** (`playground/jamo_playground.pyw` in the repo, needs Python): type code and press Run, with colors, typed input, clickable errors, every example in a menu, and Stop.
- **The VS Code extension (0.3.0)** adds hover, go to definition (into the built-in libraries too), an outline and suggestions while you type. They read the code itself, so they work while a file has mistakes.
- **`bench/run_bench.py`** times five programs in Jamo, C and Python, checks all three print the same, and draws the chart in the README.

### New examples

- **Sky Hopper** (`examples/platformer.jamo`): a three-level platformer with springs, spikes and coins, and the small helps good platformers have: a moment to still jump after running off an edge, and a jump pressed just before landing still counts.
- **Beat Run** (`examples/beat_run.jamo`): a one-button rhythm game whose whole song is made in code. Every obstacle sits on the beat, and every jump has at least 50 ms of slack either side.

### Clearer errors

- Index errors say "which has 1 item" and "1 byte", not "1 items" and "1 bytes".
- A mistake inside a generic copy also points at the line of the program that asked for it.
- A generic call given an input that gives back nothing says so.

### Checked

- About 650 tests pass. Bugs planted on purpose in a copy of the compiler were all caught: 11 for `try` and `catch`, 8 for function values.
- 3,000 random programs were checked against Python and 3,000 broken programs against both compilers, with no problems. REVIEW.md has the details.

## 0.2.0

- `jamo watch file.jamo` runs a program, then builds and runs it again each time one of its files is saved. A mistake shows straight away, and the last version that worked keeps running until it's fixed.
- Safe versions of things that stop a program: `read_file_or` and `try_write_file` in `files.jamo`, and `int_or` and `float_or` in `text.jamo`. `read_file_or` reads big files in parts, and gives the fallback for a missing file, a folder or a file in use.
- List tools for every kind of array: `has_item`, `find_item`, `count_item`, `reversed`, `swap_items` and `last_item` in `list.jamo`, and `pick` and `shuffle` in `math.jamo`.
- A Snake example, using `grid`, `timer` and `pick`.
- The prime finder says "Found 1 prime." instead of "1 primes".
- The VS Code extension comes as `jamo.vsix` on the Releases page.

## 0.1.0

### Game helpers

- `vec.jamo`: `Vec2` for places, speeds and directions, with `plus`, `minus`, `times`, `dot`, `length`, `distance`, `normalized`, `angle`, `rotated`, `lerp_to` and `limited`, and `vec2_from_angle`.
- `grid.jamo`: `Grid<T>`, a board of any type, with `get`, `set`, `inside`, `get_or`, `fill`, `count`, `copy` and `neighbours`. Going off the edge stops with an error that says the grid's size.
- `timer.jamo`: `Timer`, which fires every so many seconds, and `Cooldown`, which needs a rest between uses. Each has an `_at` version for a game's own clock.
- The guide has a new section 27 on them, and the README is rewritten for people new to programming.

### Variables outside functions

- `var score = 0` at the top level of a file makes a variable every function in the program can use and change. Any value works, including function calls.
- They're set up before `main`: each file's after the files it uses, then top to bottom. Using one before it's set up, directly or through a function, is a compile error that says which one to move.
- The memory cleaner keeps everything they hold, in every cleaning mode.
- A run error while they're being set up says "called from setting up the variables outside functions".
- 12 new error tests, a test with 20,000 rounds of garbage around them, and a three-file test of the order.

### Generics

- Functions and structs can take types: `func first<T>(items: [T]): T`, `struct Pair<A, B>`, and methods like `func Pair<A, B>.swap(): Pair<B, A>`.
- A call works out the types from its inputs, and they can be given in `< >` when it can't: `new_map<string, int>()`.
- Each set of types gets its own copy, checked like normal code, so generics run as fast as functions written by hand, and the types are still checked.
- `map.jamo` has `Map<K, V>`, which maps ints, strings, bools or enums to anything, with `set`, `get`, `get_or`, `has`, `remove`, `size`, `key_list` and `value_list`. It's checked against Python on 3,000 random steps.
- `hash_of(x)` gives a number from an int, string, bool or enum, never below 0, for hash tables.
- 25 new error messages, each tested, like "Jamo can't work out T for make from its inputs" with a hint to give the types.
- The guide has a new section 26 on generics and `Map`.

### Faster loops

- Variables held in registers are changed right where they are: `total += i` is one `add`, `i += 1` is one `inc`, and `var x = 0` puts the number straight in the register, instead of each going through `rax` and back.
- `if` and `while` compare a register variable straight against another one, a number or a simple value.
- `for` and `while` loops check their condition at the bottom, so each round takes one jump instead of two. `continue` still goes through the count and the check.
- An `if` with nothing after its last part no longer jumps to the very next instruction.
- `x % 3` multiplies by 3 directly instead of loading it into a register first.
- Benchmarks: loops 0.084 s to 0.067 s, array math 0.043 s to 0.036 s. Recursion and the particles stay about the same. `--no-optimize` keeps the old code.

### Faster game code

- Float math stays in float registers through a whole expression, instead of moving each number through a normal register for every operation. `+=` and the others on a float field work straight on the field in memory. A simple left side, like a variable, is read after the right side only when the right side calls nothing, so nothing can change it. The particle benchmark went from 0.038 s to 0.033 s, and the `min`/`max` version gains about as much.
- Small functions and methods that can never stop with an error are written into their callers instead of called, including ones that call other such functions. A run error lists the calls that led to it, so only functions that can't stop are written in place, and every error message stays the same. The particle benchmark using `min` and `max` went from 0.037 s to 0.030 s.
- Changing a field of a struct held by a variable, like `self.x += self.vx`, keeps the object in a register, with nothing pushed on the stack. When the value calls a function, the old order is kept, so nothing can change what it gives.
- Reading such a field next to an operator loads it straight into a register.
- `if` and `while` on float comparisons jump straight from the compare, giving the same answers for NaN as before.
- A game-like benchmark (5,000 particles, 1,000 frames, structs, methods and floats) is in the suite: 0.041 s before, 0.037 s now, against 1.0 s in Python and 0.011 s in C++ at -O2.

### The standard library, filled in

- `list.jamo`: `contains`, `index_of`, `insert` and `remove`, for int and string arrays (`contains_int`, `insert_string` and so on).
- `files.jamo`: folders, paths, copying, moving, deleting, file sizes and listing a folder, with names in any language.
- `json.jamo`: reads and writes JSON, with pretty output for files people may read. A mistake gives an error with its line instead of stopping. Checked against Python's own JSON reader on 544 texts.
- `term.jamo`: colors, bold, clearing the screen, padding, tables, progress bars and numbered menus.
- `log.jamo`: messages with the time and a level, to the screen and a file that's added to.
- `test.jamo`: checks for your own code, with a summary, ending with exit code 1 when any fail.
- `lerp` in `math.jamo`, and `sleep_ms` and `time_ms` in `time.jamo`.
- The guide's section 25 shows them all.

### Review phase, first pass

- A download: `release/make_release.py` makes a 210 KB zip with `jamo.exe`, the guide, the language rules, the examples, and `install.cmd` and `uninstall.cmd`, which put `jamo.exe` on your PATH and take it off again, for your Windows user only.
- Fixed: since the switch-over, the test suite had been testing the C++ compiler by default instead of `jamo.exe`. It tests `jamo.exe` again, and all of it passes.
- The guide has two new sections: "Making a whole game", with a complete game, the ideas that hold a game together, and a table of every library type to use in your own functions, and "Sharing what you make", with `--window` and what Windows shows for a downloaded `.exe`. It also says plainly that there are no variables outside functions, and which samples are run and which are only compiled.
- `jamo new --game name` makes a folder with a small window game that already works: a square moved with the arrow keys, catching coins. `jamo new` with a name starting with `--` shows how to use it, instead of making a folder by that name.
- `jamo build --window game.jamo` makes a window program, with no console window behind it, for sharing games. With no console to print to, a run error shows in a message box, with the same words as on the console. Only window programs import `LoadLibraryA` and `GetProcAddress`, which they use to find the message box.
- `is_int(text)` and `is_float(text)` in `text.jamo` say whether `int(text)` and `float(text)` would work, so a program can check what someone typed instead of stopping. They match the conversions exactly, up to the edges of 64 bits and of floats.
- Error messages put "a" or "an" before a type: "this value is a string", "The input x must be an int".
- The links leak test allows the same small handle wobble as the web tests. Windows' own networking threads move it by up to 4, the same after 1,500 links as after 300.

### Phase 6

- Phase 6 is done. On a brand-new Windows user with nothing but Windows on the PATH, the Jamo-written `jamo.exe` ran every console sample in the guide, built the graphics, sound and internet samples and every example into the same files as on the main account, and built itself twice into the same file.
- The compiler compiles itself under `--gc-test`, cleaning at every allocation: 117 minutes, and the same compiler as the normal build, byte for byte.
- Faster programs, with the language unchanged (in both compilers, so they still make the same bytes):
  - `items[i]` and `items[i] = x` check the index and reach the item right in the program's code, calling the runtime only to stop with the error.
  - `items.add(x)` puts the item straight in when there's room, and only calls the runtime to grow.
  - A chain of `+` on text, like `"item " + string(i) + " done"`, and f-strings with 2 or more parts are made in one go, instead of a new string at every step.
  - Comparing text answers at once when both sides are the same string.
  - Comparisons, `+`, `-`, `+=` and `-=` with an int that fits in 32 bits use it straight from the instruction.
  - The cleaner keeps its table of blocks between cleans while it's 2 MB or less, so a program that cleans often doesn't ask Windows for new memory each time.
  - Jumps and returns that can never run are left out, and small stack moves use the short instruction.
  - The benchmarks: array math 0.122 s to 0.038 s, string joining 0.281 s to 0.143 s, loops 0.093 s to 0.081 s.
- The compiler written in Jamo only cuts a file into lines when an error shows one, and a whole build of it went from 0.134 s to 0.092 s.
- `jamo build` tries again for up to a second when Windows holds the old `.exe` for a moment, like while scanning it for viruses, before saying it can't write it.
- The speaker leak test opens and closes the speakers 2,000 times and checks that memory's low points stay level, since memory goes up and down as the cleaner runs. A planted real leak still fails it.
- Switched over: `jamo.exe` is now the compiler written in Jamo. `build.bat` builds the C++ compiler as `jamo_cpp.exe`, uses it to build `jamo.exe`, then has `jamo.exe` build itself and checks the two are the same file. The C++ compiler stays in `src`, so Jamo can always be rebuilt from scratch.
- The web tests allow the handle count to move by 4 instead of 2. Windows' own pool moves it by about 3 either way, the same after 2,000 requests as after 8,000, so it was never a leak.
- Step 1: the lexer written in Jamo, in `compiler/lexer.jamo`, gives exactly the C++ lexer's tokens and errors.
- `jamo tokens file.jamo` prints the tokens, for checking the Jamo-written lexer. It's for developing Jamo.
- Step 2: the parser written in Jamo, in `compiler/parser.jamo` and `compiler/ast.jamo`, gives exactly the C++ parser's tree and errors. `jamo ast file.jamo` prints that tree.
- Step 3: the checker written in Jamo, in `compiler/checker.jamo`, with `compiler/modules.jamo` for loading every file a program uses and `compiler/errors.jamo` for error messages, gives exactly the C++ checker's errors, warnings and checked tree. `jamo checked file.jamo` prints them.
- Step 4: the code generator written in Jamo, in `compiler/codegen.jamo`, `compiler/assembler.jamo` and `compiler/runtime.jamo` (made from the runtime's source by `make_runtime.py`), makes exactly the C++ one's machine code, strings and imports, byte for byte. `jamo code flags file.jamo` prints them.
- Step 5: the PE writer written in Jamo, in `compiler/pe.jamo`, makes exactly the C++ one's `.exe` files, byte for byte. `compiler/exe.jamo` builds a program with the whole compiler written in Jamo, and it can build itself: the C++ build of it, its own build and that build's build are the same file.
- Step 6: the `jamo` command written in Jamo, in `compiler/jamo.jamo`, with `build`, `run`, `check`, `new`, `version` and `help`. It prints exactly what the C++ `jamo.exe` prints, and every test passes with it. The self-compile test passes: stage 2 and stage 3 are the same file, byte for byte, and so is stage 1 from the C++ compiler.
- Programs that make lots of short-lived text or arrays run faster: `text[i]` no longer makes a new string, empty arrays use one block instead of two, and memory is cleaned less often. The Jamo-written checker went from 0.24 s to 0.14 s on its own source.

### After Phase 5

- `const NAME = value` at the top level, for values known before the program runs.
- `+=` joins text, like `word += "s"`.
- Dividing by a constant of 2 or more uses a multiply instead of a slow division, and the line number is only noted when a division by zero actually happens. The loop benchmark got about 1.7x faster.
- `dict.jamo` (Dict and TextDict), `builder.jamo` (TextBuilder) and `bytes.jamo` (Bytes), with the self-hosted compiler in mind.
- Each function keeps its busiest variables in registers, a few percent faster. `--no-optimize` turns it off.

### Phase 5

- Five new examples: bouncing balls with a sound on each bounce, Breakout, a sign-up form, a spinning 3D scene, and a program that fetches a web page.
- ui: moving the keyboard onto a list no longer chooses its first item, and sliders show whole numbers without .0.
- net: links between programs for multiplayer, with `listen`, `listen_here`, `connect`, `new_links()`, `send()` and `messages()`. Each message arrives whole.
- net: background requests with `start_get` and `start_post`, checked each frame with `done()`, and `cancel()`.
- `text.jamo`: `split`, `find`, `contains`, `starts_with`, `ends_with`, `slice`, `replace`, `trim`, `upper`, `lower`, `join` and `repeat`, plus `sort_ints`, `sort_strings`, `reverse_ints` and `reverse_strings`.
- `time.jamo`: `seconds_since_start()`, `sleep(seconds)`, and `now()` for the date and time of day.
- `math.jamo`: square roots, angles, powers, `floor`, `ceil` and `round`, `min`, `max` and `clamp` for floats and ints, `pi()`, and random numbers with `random_int`, `random_float` and `random_seed`.
- An `extern` can be declared again with exactly the same DLL, inputs and answer, so a program can declare `sqrt` or `Sleep` while using a library that has it. Ones that differ give an error that says how.
- `net.jamo`: web requests with `get` and `post` over HTTP and HTTPS, with status codes, timeouts, and clear errors that don't stop the program.
- `memory_text(address, bytes)` makes text from bytes in memory, for libraries.
- `g3d.jamo`: 3D with a camera, depth, textures, sunlight, 4 lamps, fog, cubes, spheres, planes, your own meshes and OBJ model files. 2D drawing goes on top.
- `ui.jamo`: labels, panels, buttons, checkboxes, sliders, lists and text boxes, with Tab between them, a light and a dark theme, and layouts that follow the window's size.
- window: `typed()`, `key_repeated`, `mouse_pressed`, and the delete, home and end keys.
- `sound.jamo`: plays WAV files and made-up tones, up to 64 at once, with volume for each sound and for everything.
- gfx: small text no longer shows stray marks from the letter below.
- `gfx.jamo`: 2D drawing with OpenGL 3.3, with rectangles, circles, lines, text, PNG pictures and pixel reading. `png.jamo` reads PNG files by itself.
- `extern "OpenGL"` finds OpenGL's functions the first time they're called, and `f32` passes 32-bit floats. `byte(text, i)` gives a byte's number.
- `window.jamo`, built into jamo.exe: open a window, read the keyboard and mouse, and keep a steady frame rate.
- `fail(message)` stops with a run error, for libraries.
- `extern` calls Windows functions from any DLL, with `callback(f)`, `wide(text)`, `memory(bytes)` and `peek_`/`poke_` for libraries.

### Phase 4

- The `\r` escape, the character at the end of a Windows line.
- `jamo check`, `jamo new`, `jamo version` and `jamo help`.
- Several syntax mistakes show in one run, with warnings for unused variables and code that can never run.
- Run errors show the function calls that led there.
- Programs work out constants, leave out code that can't run, and jump straight on comparisons. `--no-optimize` turns this off, for testing.
- A VS Code extension, seven tested examples including a Lunar Lander game, and a guide where every sample is run by the tests.

### Memory Cleaner

- Programs free unused strings, arrays and structs by themselves, and stay at a steady memory size.
- `--gc-off`, `--gc-test` and `--gc-check` test the cleaner. They aren't for normal programs.
- Making small strings, arrays and structs is much faster, because Jamo now hands out blocks of up to 512 bytes itself instead of asking Windows for each one.

### Phase 3

- `text[i]`, and lines that carry on after an operator, a comma or an open bracket.
- Arrays: `[1, 2]`, `add`, `pop`, `len`, `for item in items`, and clear errors for going outside them.
- Structs with fields and methods. Arrays and structs are shared when assigned.
- Enums and `match`.
- Modules with `use`.
- `input()`, `args()`, `read_file`, `write_file`, `exists`, `int(text)` and `float(text)`.

### Phase 2

- Strings: `+`, `==`, `!=`, `len`, `string(x)` and escapes. UTF-8 passes through unchanged.
- F-strings, like `f"Score: {score}"`.
- Floats, with `int(x)` and `float(x)`. Printing rounds exactly, and mixing ints and floats is a compile error.
- `and`, `or`, `not` and `elif`.
- `for i in 0..10`, `break`, `continue`, `%`, `+=`, `-=`, `*=` and `/=`.
- Run errors now show the file and line. Running out of memory stops with a clear error.

### Phase 1

- `jamo build` and `jamo run`.
- `int` (64-bit) and `bool`, variables, functions, recursion, `if`/`else`, `while`, math, comparisons, `print` and comments.
- Clear errors with the line, a marker and suggestions like "Did you mean score?".
- Real x86-64 machine code in real Windows `.exe` files, written with no assembler or linker.
