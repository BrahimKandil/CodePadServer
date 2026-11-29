import 'package:flutter_test/flutter_test.dart';
import 'package:codepad/modules/editor/code_analysis.dart';
import 'package:codepad/modules/editor/error_checks.dart';
import 'package:codepad/modules/editor/project.dart';

ProjectFile f(String path, String content) =>
    ProjectFile(path: path, language: languageForPath(path), content: content);

void main() {
  group('bracket and quote balance', () {
    test('points at the line the bracket opened on', () {
      final d = findSyntaxErrors(f('main.py', 'print(calc(5,2)\n'));
      expect(d, isNotEmpty);
      expect(d.single.message, 'The ( is never closed');
      expect(d.single.line, 1);
    });

    test('names the opener when a different closer ends it', () {
      final d = findSyntaxErrors(f('main.py', 'x = 1\ny = [1, 2)\n'));
      expect(d.single.line, 2);
      expect(d.single.message, '[ is closed by )');
    });

    test('a bracket inside a string or a comment is not code', () {
      expect(findSyntaxErrors(f('main.py', 's = "(["\nprint(1)\n')), isEmpty);
      expect(findSyntaxErrors(f('main.py', '# a closing ) here\nprint(1)\n')), isEmpty);
      expect(findSyntaxErrors(f('script.js', 'const s = "});";\nconsole.log(s);\n')), isEmpty);
    });

    test('a multi-line python string is fine', () {
      expect(findSyntaxErrors(f('main.py', 'doc = """\n([)\n"""\nprint(1)\n')), isEmpty);
    });

    test('a javascript template literal spans lines without complaining', () {
      expect(findSyntaxErrors(f('script.js', 'const s = `([\n)]`;\nconsole.log(s);\n')), isEmpty);
    });

    test('a directive line is not compiled, so it is not checked', () {
      expect(
        findSyntaxErrors(f('main.cpp', '#define MAX(a,b) ((a)>(b)?(a):(b)\nint main(){}\n')),
        isEmpty,
      );
    });

    test('a string with no closing quote is reported', () {
      final d = findSyntaxErrors(f('main.py', 'print("oops\nprint(2)\n'));
      expect(d.single.message, 'The string is never closed');
      expect(d.single.line, 1);
    });

    test('html and css are left alone', () {
      expect(findSyntaxErrors(f('index.html', '<div>\n')), isEmpty);
      expect(findSyntaxErrors(f('style.css', '.a { color: red;\n')), isEmpty);
    });
  });

  group('undefined python names', () {
    test('suggests the spelling for a mistyped call', () {
      final d = findUndefinedNames(f('main.py', 'def calc(a, b):\n    return a\nprut(calc(5,2))\n'), const []);
      expect(d.single.message, 'prut is not defined. Did you mean print?');
      expect(d.single.line, 3);
    });

    test('catches a lost = or ( in front of a call', () {
      final d = findUndefinedNames(f('main.py', 'prut int(zeros)\n'), const []);
      expect(d.single.message, contains('prut'));
      expect(d.single.line, 1);
    });

    test('the whole lesson file is clean except for the typo', () {
      final file = f('main.py', '''
import numpy as np


def function(text):
    return text


def calc(a: int, b: int):
    return a**b


print(calc(5, 2))
zeros = np.zeros(3)
arr = np.array([1, 2, 3])
rng = np.arange(5)
lin = np.linspace(0, 1, 5)
prut int(zeros)
''');
      final names = findUndefinedNames(file, const []);
      expect(names.map((d) => d.message), ['prut is not defined. Did you mean print?']);
      expect(names.single.line, 17);
    });

    test('parameters, loops and aliases all count as defined', () {
      const src = '''
from os import path as p
import json

def walk(node, depth=0):
    for child in node:
        total = child + depth
    with open("a") as fh:
        data = json.load(fh)
    try:
        pass
    except ValueError as e:
        print(e, total, p, data)
    return print(walk)
''';
      expect(findUndefinedNames(f('main.py', src), const []), isEmpty);
    });

    test('a name another file defines is an import, not an undefined name', () {
      final main2 = f('main2.py', 'class Book:\n    pass\n');
      final main = f('main.py', 'b = Book("Dune")\n');
      expect(findUndefinedNames(main, [main, main2]), isEmpty);
      expect(findMissingImports(main, [main, main2]), isNotEmpty);
    });

    test('nothing is reported for other languages', () {
      expect(findUndefinedNames(f('main.cpp', 'prut(1);\n'), const []), isEmpty);
    });
  });

  group('console guidance for a missing library', () {
    test('python says what the sandbox can and cannot do', () {
      final hint = runGuidance(
        'python',
        "ModuleNotFoundError: No module named 'numpy'",
      );
      expect(hint, contains('numpy is not in the sandbox'));
      expect(hint, contains('!install numpy'));
      expect(hint, contains('open Libraries'));
      expect(hint, contains('from helpers import my_function'));
      expect(hint, isNot(contains('pip install numpy')));
    });

    test('a numpy import is told the honest limit about compiled packages', () {
      final hint = runGuidance('python', "ModuleNotFoundError: No module named 'pandas.core'");
      expect(hint, contains('!install pandas'));
      expect(hint, contains('built from C code'));
    });

    test('javascript asks for the package the sandbox could not find', () {
      final hint = runGuidance('javascript', '''
Error: Cannot find module 'ms'
Require stack:
- /box/script.js
  code: 'MODULE_NOT_FOUND',
''');
      expect(hint, contains('ms is not in the sandbox'));
      expect(hint, contains('!install ms'));
      expect(hint, contains('require("path")'));
    });

    test('a relative require is a missing file, not a missing package', () {
      expect(
        runGuidance('javascript',
            "Error: Cannot find module './helpers'\n  code: 'MODULE_NOT_FOUND',"),
        isNull,
      );
      // Node builtins answer with the same words and need no install.
      expect(runGuidance('javascript', 'SyntaxError: Unexpected token'), isNull);
    });

    test('java names the symbol the compiler lost', () {
      final hint = runGuidance('java', '''
Main.java:3: error: cannot find symbol
    Book b = new Book("Dune");
               ^
  symbol:   class Book
  location: class Main
''');
      expect(hint, contains('Book'));
      expect(hint, contains('.java file to this project'));
    });

    test('a java package that does not exist is called external', () {
      final hint = runGuidance('java', 'Main.java:1: error: package org.json does not exist');
      expect(hint, contains('org.json is an external package'));
    });

    test('c and cpp point at the header that has to join the project', () {
      final hint = runGuidance(
        'cpp',
        'main.cpp:2:10: fatal error: utils.h: No such file or directory',
      );
      expect(hint, contains('utils.h was not found'));
      expect(hint, contains('add it to this project'));
      expect(runGuidance('c', 'undefined reference to `add2\''), contains('add2'));
    });

    test('an unrelated failure gets no advice', () {
      expect(runGuidance('python', 'ZeroDivisionError: division by zero'), isNull);
      expect(runGuidance('python', ''), isNull);
      expect(runGuidance('html', 'whatever'), isNull);
    });
  });

  group('the C family', () {
    test('a .c file is its own language and still takes .h and .c siblings', () {
      expect(languageForPath('main.c'), 'c');
      expect(languageForPath('calc.h'), 'cpp');
      expect(bundlesWith('c', 'cpp'), isTrue);
      expect(bundlesWith('c', 'python'), isFalse);
      expect(bundlesWith('python', 'python'), isTrue);
    });

    test('c is offered in the language list with a runnable template', () {
      expect(kLanguages, contains('c'));
      expect(kDefaultName['c'], 'main.c');
      expect(kTemplates['c'], contains('#include <stdio.h>'));
    });

    test('a C project bundle is checked like C++', () {
      expect(findSyntaxErrors(f('main.c', 'int main(){ printf("%d", 1);\n')), isNotEmpty);
    });
  });
}
