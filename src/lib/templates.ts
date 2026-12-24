export interface Template { name: string; about: string; open: string; files: Record<string, string> }

export const templates: Template[] = [
  {
    name: 'Web page', about: 'HTML, CSS and JavaScript, no tools needed', open: 'index.html',
    files: {
      'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width" />
    <title>My page</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <h1>Hello</h1>
    <button id="count">Clicked 0 times</button>
    <script src="script.js"></script>
  </body>
</html>
`,
      'style.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 40rem;
  margin: 4rem auto;
  padding: 0 1rem;
}
`,
      'script.js': `const button = document.querySelector('#count')
let clicks = 0

button.addEventListener('click', () => {
  clicks += 1
  button.textContent = \`Clicked \${clicks} times\`
})
`,
    },
  },
  {
    name: 'Python', about: 'One script to start from', open: 'main.py',
    files: {
      'main.py': `def greet(name):
    return f"Hello, {name}!"


print(greet("world"))
`,
      '.gitignore': '__pycache__/\n.venv/\n',
    },
  },
  {
    name: 'JavaScript', about: 'A Node.js program', open: 'main.js',
    files: {
      'package.json': `{
  "name": "my-project",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node main.js"
  }
}
`,
      'main.js': `function greet(name) {
  return \`Hello, \${name}!\`
}

console.log(greet('world'))
`,
      '.gitignore': 'node_modules/\n',
    },
  },
  {
    name: 'Rust', about: 'A Cargo program', open: 'src/main.rs',
    files: {
      'Cargo.toml': `[package]
name = "my-project"
version = "0.1.0"
edition = "2024"

[dependencies]
`,
      'src/main.rs': `fn greet(name: &str) -> String {
    format!("Hello, {name}!")
}

fn main() {
    println!("{}", greet("world"));
}
`,
      '.gitignore': 'target/\n',
    },
  },
  {
    name: 'Go', about: 'A Go module', open: 'main.go',
    files: {
      'go.mod': 'module my-project\n\ngo 1.24\n',
      'main.go': `package main

import "fmt"

func greet(name string) string {
	return "Hello, " + name + "!"
}

func main() {
	fmt.Println(greet("world"))
}
`,
    },
  },
]
