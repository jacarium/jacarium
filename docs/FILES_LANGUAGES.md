# Files: languages of the code mode

A text file of the Files section that is not Markdown opens in the editor's
code mode. This is the table of what it recognises: generated from the code
(`src/utils/codeLanguages.js` over `@codemirror/language-data`, and
`completionLevelOf` in
`src/components/features/documents/codemirror/codeMode.js`).

- **Highlighting**: every language below has a CodeMirror grammar, loaded the
  first time a file of that language is opened.
- **Completion** is one of three levels, read from the language itself:
  - `language`: the language package has completion sources of its own
    (JavaScript / TypeScript: the names in scope, keywords and snippets; CSS,
    SCSS, Less, Sass: properties, values, pseudo-classes; HTML, Vue, PHP,
    Angular: tags, attributes and their values; Python: the names of the
    file's scopes, keywords, builtins; SQL and its dialects: keywords and
    types; Go: names in scope and snippets; Jinja, Liquid: tags and filters;
    XML: closing tags);
  - `keywords`: the language carries a keyword list - those words, plus the
    words of the file;
  - `words`: the words of the file.
- The extensions and file names are CodeMirror's registry plus this app's own
  mappings (`.zsh`, `.env`, `.gitconfig`, `Containerfile`, ...). A pattern in
  slashes is a file-name pattern.
- A file's language can be changed by hand from the status bar; the choice is
  remembered per file on the device.

| Language | Extensions and file names | Highlighting | Completion |
| --- | --- | --- | --- |
| Angular Template | (chosen by hand) | yes | language |
| APL | .dyalog .apl | yes | words |
| ASN.1 | .asn .asn1 | yes | words |
| Asterisk | /^extensions\.conf$/ | yes | words |
| Brainfuck | .b .bf | yes | words |
| C | .c .h .ino | yes | words |
| C# | .cs | yes | keywords |
| C++ | .cpp .c++ .cc .cxx .hpp .h++ .hh .hxx .cu .cuh .ixx .inl .ipp .tpp | yes | words |
| Clojure | .clj .cljc .cljx | yes | keywords |
| ClojureScript | .cljs | yes | keywords |
| Closure Stylesheets (GSS) | .gss | yes | keywords |
| CMake | .cmake .cmake.in /^CMakeLists\.txt$/ cmakelists.txt | yes | words |
| Cobol | .cob .cpy | yes | words |
| CoffeeScript | .coffee | yes | words |
| Common Lisp | .cl .lisp .el | yes | words |
| CQL | .cql | yes | language |
| Crystal | .cr | yes | words |
| CSS | .css | yes | language |
| Cypher | .cyp .cypher | yes | words |
| Cython | .pyx .pxd .pxi | yes | keywords |
| D | .d | yes | words |
| Dart | .dart | yes | keywords |
| Diff | .diff .patch | yes | words |
| Dockerfile | /^Dockerfile$/ .dockerfile containerfile dockerfile.* containerfile.* | yes | words |
| DTD | .dtd | yes | words |
| Dylan | .dylan .dyl .intr | yes | words |
| EBNF | (chosen by hand) | yes | words |
| ECL | .ecl | yes | words |
| edn | .edn | yes | keywords |
| Eiffel | .e | yes | words |
| Elm | .elm | yes | words |
| Erlang | .erl | yes | words |
| Esper | (chosen by hand) | yes | words |
| F# | .fs | yes | keywords |
| Factor | .factor | yes | words |
| FCL | (chosen by hand) | yes | words |
| Forth | .forth .fth .4th | yes | words |
| Fortran | .f .for .f77 .f90 .f95 | yes | words |
| Gas | .s | yes | words |
| Gherkin | .feature | yes | words |
| Go | .go | yes | language |
| Groovy | .groovy .gradle /^Jenkinsfile$/ jenkinsfile | yes | words |
| Haskell | .hs | yes | words |
| Haxe | .hx | yes | words |
| HTML | .html .htm .handlebars .hbs .xhtml .svelte .astro .ejs .cshtml .razor .erb | yes | language |
| HTTP | (chosen by hand) | yes | words |
| HXML | .hxml | yes | words |
| IDL | .pro | yes | keywords |
| Java | .java | yes | words |
| JavaScript | .js .mjs .cjs .es6 | yes | language |
| JavaScript JSX | .jsx | yes | language |
| Jinja | .j2 .jinja .jinja2 | yes | language |
| JSON | .json .map .jsonc .json5 .jsonl .ndjson .geojson .webmanifest .ipynb .code_workspace .code-workspace .har .babelrc .eslintrc .prettierrc .stylelintrc composer.lock .swcrc | yes | words |
| JSON-LD | .jsonld | yes | words |
| Julia | .jl | yes | keywords |
| Kotlin | .kt .kts | yes | keywords |
| LaTeX | .text .ltx .tex | yes | words |
| Less | .less | yes | language |
| Liquid | .liquid | yes | language |
| LiveScript | .ls | yes | words |
| Lua | .lua | yes | words |
| MariaDB SQL | (chosen by hand) | yes | language |
| Markdown | .md .markdown .mkd | yes | language |
| Mathematica | .m .nb .wl .wls | yes | words |
| Mbox | .mbox | yes | keywords |
| mIRC | .mrc | yes | words |
| Modelica | .mo | yes | keywords |
| MS SQL | (chosen by hand) | yes | language |
| MscGen | .mscgen .mscin .msc | yes | words |
| MsGenny | .msgenny | yes | words |
| MUMPS | .mps | yes | words |
| MySQL | .mysql | yes | language |
| Nginx | /nginx.*\.conf$/ | yes | words |
| NSIS | .nsh .nsi | yes | words |
| NTriples | .nt .nq | yes | words |
| Objective-C | .m | yes | keywords |
| Objective-C++ | .mm | yes | keywords |
| OCaml | .ml .mli .mll .mly | yes | keywords |
| Octave | .m | yes | words |
| Oz | .oz | yes | words |
| Pascal | .p .pas | yes | words |
| Perl | .pl .pm .t | yes | words |
| PGP | .asc .pgp .sig | yes | words |
| PHP | .php .php3 .php4 .php5 .php7 .phtml | yes | words |
| Pig | .pig | yes | keywords |
| PLSQL | .pls | yes | language |
| PostgreSQL | .psql | yes | language |
| PowerShell | .ps1 .psd1 .psm1 | yes | words |
| Properties | .properties .ini .in .cfg .conf .cnf .env .desktop .service .prefs .gitconfig .gitattributes .gitmodules .editorconfig .npmrc .yarnrc .flake8 .pylintrc .env.* | yes | words |
| ProtoBuf | .proto | yes | keywords |
| Pug | .pug .jade | yes | words |
| Puppet | .pp | yes | words |
| Python | .BUILD .bzl .py .pyw /^(BUCK\|BUILD)$/ .pyi build.bazel workspace | yes | language |
| Q | .q | yes | words |
| R | .r .R | yes | keywords |
| RPM Changes | (chosen by hand) | yes | words |
| RPM Spec | .spec | yes | words |
| Ruby | .rb /^(Gemfile\|Rakefile)$/ .gemspec .rake .ru gemfile rakefile vagrantfile brewfile podfile | yes | keywords |
| Rust | .rs | yes | words |
| SAS | .sas | yes | words |
| Sass | .sass | yes | language |
| Scala | .scala | yes | keywords |
| Scheme | .scm .ss | yes | words |
| SCSS | .scss | yes | language |
| Shell Script | .sh .ksh .bash /^PKGBUILD$/ .zsh .fish .command .bashrc .bash_profile .bash_aliases .bash_logout .zshrc .zshenv .zprofile .profile .envrc pkgbuild | yes | keywords |
| Sieve | .siv .sieve | yes | words |
| Smalltalk | .st | yes | words |
| SML | .sml .sig .fun .smackspec | yes | keywords |
| Solr | (chosen by hand) | yes | words |
| SPARQL | .rq .sparql | yes | words |
| Spreadsheet | (chosen by hand) | yes | words |
| SQL | .sql | yes | language |
| SQLite | (chosen by hand) | yes | language |
| Squirrel | .nut | yes | keywords |
| sTeX | (chosen by hand) | yes | words |
| Stylus | .styl | yes | keywords |
| Swift | .swift | yes | words |
| SystemVerilog | .v .sv .svh | yes | words |
| Tcl | .tcl | yes | words |
| Textile | .textile | yes | words |
| TiddlyWiki | (chosen by hand) | yes | words |
| Tiki wiki | (chosen by hand) | yes | words |
| TOML | .toml pipfile cargo.lock poetry.lock uv.lock | yes | words |
| Troff | .1 .2 .3 .4 .5 .6 .7 .8 .9 | yes | words |
| TTCN | .ttcn .ttcn3 .ttcnpp | yes | keywords |
| TTCN_CFG | .cfg | yes | words |
| Turtle | .ttl | yes | words |
| TypeScript | .ts .mts .cts | yes | language |
| TypeScript JSX | .tsx | yes | language |
| VB.NET | .vb | yes | keywords |
| VBScript | .vbs | yes | words |
| Velocity | .vtl | yes | words |
| Verilog | .v | yes | words |
| VHDL | .vhd .vhdl | yes | words |
| Vue | .vue | yes | language |
| Web IDL | .webidl | yes | keywords |
| WebAssembly | .wat .wast | yes | words |
| XML | .xml .xsl .xsd .svg .plist .csproj .vbproj .fsproj .props .targets .xaml .xslt .rss .atom .wsdl .resx .storyboard .xib | yes | language |
| XQuery | .xy .xquery .xq .xqm .xqy | yes | words |
| Xù | .xu | yes | words |
| Yacas | .ys | yes | words |
| YAML | .yaml .yml .clang-format .clang-tidy .yamllint | yes | words |
| Z80 | .z80 | yes | words |

## Named, shown as plain text

Languages an IDE recognises for which CodeMirror has no grammar. The status
bar names them; the text is not highlighted and completion offers the words
of the file:

AWK, AsciiDoc, AutoHotkey, Batch, BibTeX, Bicep, CODEOWNERS, CSV, Elixir, GLSL, Git Commit, Git Rebase, Go Checksums, Go Module, GraphQL, HCL, HLSL, Ignore, Kusto, Lock File, Log, MDX, Makefile, Nim, Nix, Org, Prisma, Procfile, Raku, ShaderLab, Solidity, TSV, Terraform, Zig, reStructuredText, sed.

Any other file opens as **Plain Text** (words-of-the-file completion).

## What a language server would take

Completion here is local: a parser per language and the words of the file.
Full language-server completion (types, imports across files, diagnostics)
is not part of this. It would need: a language server per language installed
or bundled and started by the main process inside the chosen folder; an LSP
client in the editor (document sync, completion, hover, diagnostics over
JSON-RPC, relayed through IPC); a decision on trust, since a language server
executes project configuration; and settings for which servers run. That is
a feature of its own.
