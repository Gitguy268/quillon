type Hook = () => unknown
/** Run each time a folder was opened or trusted, for the parts that keep something per folder.
 *  On its own because the modules that register here also import each other. */
export const openedHooks: Hook[] = []
export const whenOpened = (h: Hook) => void openedHooks.push(h)
