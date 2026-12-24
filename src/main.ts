import '@fontsource-variable/schibsted-grotesk'
import '@fontsource/commit-mono/400.css'
import '@fontsource/commit-mono/700.css'
import '@xterm/xterm/css/xterm.css'
import './app.css'
import { mount } from 'svelte'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
