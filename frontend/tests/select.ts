import type { UserEvent } from '@testing-library/user-event';

/** La lista desplegada del combobox, si está abierta. */
function listOf(trigger: HTMLElement): HTMLElement | null {
  const root = trigger.parentElement;
  return root === null ? null : root.querySelector<HTMLElement>('[role="listbox"]');
}

/**
 * Despliega un `Select` de la consola y devuelve sus opciones, en el orden en que se pintan.
 *
 * Las opciones de un combobox solo existen mientras está desplegado: es la única forma de leer lo
 * que el control ofrece sin elegir nada (el `<select>` nativo las publicaba siempre). Abrir dos
 * veces seguidas no lo cierra: si ya está desplegado se leen las opciones que ya hay.
 */
export async function openOptions(
  user: UserEvent,
  trigger: HTMLElement,
): Promise<readonly HTMLElement[]> {
  let list = listOf(trigger);
  if (list === null) {
    await user.click(trigger);
    list = listOf(trigger);
  }
  if (list === null) {
    throw new Error('el selector no se ha desplegado');
  }
  return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
}

/** Cierra el `Select` desplegado sin elegir nada; el foco vuelve al disparador. */
export async function closeOptions(user: UserEvent, trigger: HTMLElement): Promise<void> {
  await user.keyboard('{Escape}');
  if (listOf(trigger) !== null) {
    throw new Error('el selector sigue desplegado tras Escape');
  }
}

/**
 * Valor vigente de un `Select` de la consola: abre el combobox, lee el `data-value` de la opción
 * marcada y lo cierra. Es el observable que reemplaza al `.value` del `<select>` nativo.
 */
export async function selectedValue(user: UserEvent, trigger: HTMLElement): Promise<string | null> {
  const marked = (await openOptions(user, trigger)).find(
    (option) => option.getAttribute('aria-selected') === 'true',
  );
  await closeOptions(user, trigger);
  return marked?.dataset.value ?? null;
}

/**
 * Elige un valor en un `Select` de la consola: abre el combobox y pulsa la opción por su valor.
 *
 * El control ya no es un `<select>` nativo, así que `userEvent.selectOptions` no aplica; las
 * opciones publican `data-value`, de modo que la elección no depende del texto visible.
 */
export async function pickOption(
  user: UserEvent,
  trigger: HTMLElement,
  value: string,
): Promise<void> {
  const option = (await openOptions(user, trigger)).find(
    (candidate) => candidate.dataset.value === value,
  );
  if (option === undefined) {
    throw new Error(`el selector no ofrece la opción ${value}`);
  }
  await user.click(option);
}
