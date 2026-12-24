/** Common errors in plain words, for the Beginner style. The first match wins. */
const rules: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/ModuleNotFoundError: No module named '([\w.]+)'/, (m) => `Python can't find the package ${m[1]}. Installing it usually helps: pip install ${m[1].split('.')[0]}`],
  [/Cannot find (?:module|package) '([^'./][^']*)'/, (m) => `The package ${m[1]} is not installed in this project. Try: npm install ${m[1]}`],
  [/Cannot find module '([^']+)'/, (m) => `The file ${m[1]} doesn't exist. Check the name and folder in the import.`],
  [/IndentationError|TabError/, () => 'The spaces at the start of a line are off. Lines that belong together need the same number of spaces.'],
  [/SyntaxError: (.+)/, (m) => `The code can't be read at the marked spot (${m[1].trim()}). Look for a missing bracket, quote, comma or colon, often one line earlier.`],
  [/NameError: name '(\w+)' is not defined|ReferenceError: (\w+) is not defined|undefined: (\w+)|cannot find value `(\w+)`/, (m) => `The name ${m.slice(1).find(Boolean)} isn't known here. Check the spelling, and that it is created before this line.`],
  [/TypeError: Cannot read propert(?:y|ies) of (undefined|null)(?: \(reading '(\w+)'\))?/, (m) => `The code asks for ${m[2] ?? 'something'} on a value that is ${m[1]}. Check where that value should have been filled in.`],
  [/TypeError: (.+)/, (m) => `A value has a different type than the code expects: ${m[1].trim()}`],
  [/(?:IndexError|index out of (?:range|bounds))/i, () => 'The code asks for an item past the end of a list. Counting starts at 0, so a list of 3 ends at 2.'],
  [/KeyError: (.+)/, (m) => `The dictionary has no entry ${m[1].trim()}.`],
  [/ZeroDivisionError|divide by zero/, () => 'Something is divided by zero. Check the number before dividing.'],
  [/EADDRINUSE|[Aa]ddress already in use/, () => 'Another program already uses this port. It may be an earlier run that is still going.'],
  [/error\[E0382\]/, () => 'A value is used after it was given away. Pass a reference with &, or make a copy with .clone().'],
  [/error\[E0308\]/, () => 'A value has a different type than this spot needs. The arrows in the message show both types.'],
  [/command not found: ([\w.+-]+)|'?([\w.+-]+)'?: (?:command )?not found(?!:)|The term '([^']+)' is not recognized/m, (m) => `${m.slice(1).find(Boolean)} isn't installed on this computer, or the terminal can't find it.`],
  [/[Pp]ermission denied/, () => "This file or folder can't be used with your account's rights."],
  [/No such file or directory(?:: '([^']+)')?|ENOENT/, (m) => `${m[1] ?? 'A file the code needs'} doesn't exist. Check the name and the folder it should be in.`],
]

export function hint(output: string): string | null {
  // Colours and cursor moves would split the words up.
  const plain = output.replace(/\x1b\[[\d;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g, '')
  for (const [pattern, explain] of rules) {
    const m = plain.match(pattern)
    if (m) return explain(m)
  }
  return null
}
