import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Checkbox } from '../src/components/ui/Form/Checkbox';
import { MultiSelect } from '../src/components/ui/Form/MultiSelect';
import { NumberInput } from '../src/components/ui/Form/NumberInput';
import { Radio } from '../src/components/ui/Form/Radio';
import { RangeSlider } from '../src/components/ui/Form/RangeSlider';
import { Select } from '../src/components/ui/Form/Select';
import { TextInput } from '../src/components/ui/Form/TextInput';
import { Toggle } from '../src/components/ui/Form/Toggle';
import { pickOption, closeOptions, openOptions } from './select';

describe('TextInput', () => {
  it('asocia la etiqueta al campo y emite cada cambio', async () => {
    const user = userEvent.setup();
    const changes: string[] = [];

    function Harness() {
      const [value, setValue] = useState('');
      return (
        <TextInput
          label="Mensaje de la revisión"
          value={value}
          onChange={(next) => {
            changes.push(next);
            setValue(next);
          }}
        />
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText('Mensaje de la revisión');
    await user.type(input, 'ab');
    expect(changes).toEqual(['a', 'ab']);
    expect(input).toHaveValue('ab');
  });

  it('declara el error con aria-invalid, lo anuncia y enlaza su descripción', () => {
    render(
      <TextInput
        label="Identificador estable"
        value=""
        onChange={() => undefined}
        error="no coincide con el patrón"
      />,
    );

    const input = screen.getByLabelText('Identificador estable');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? '')).toHaveTextContent(
      'no coincide con el patrón',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('no coincide con el patrón');
  });

  it('no se puede editar cuando está deshabilitado', () => {
    render(<TextInput label="Acción" value="ALLOW" onChange={() => undefined} disabled />);
    expect(screen.getByLabelText('Acción')).toBeDisabled();
  });
});

describe('NumberInput', () => {
  it('publica el rango permitido y recorta al máximo', () => {
    const onChange = vi.fn();
    render(<NumberInput label="Prioridad" value={100} min={0} max={10000} onChange={onChange} />);

    const input = screen.getByLabelText('Prioridad');
    expect(input).toHaveAttribute('min', '0');
    expect(input).toHaveAttribute('max', '10000');

    fireEvent.change(input, { target: { value: '20000' } });
    expect(onChange).toHaveBeenLastCalledWith(10000);
    fireEvent.change(input, { target: { value: '-5' } });
    expect(onChange).toHaveBeenLastCalledWith(0);
  });
});

describe('Select', () => {
  it('ofrece exactamente las opciones publicadas y avisa del cambio', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select
        label="Tipo (nivel de precedencia)"
        value="blacklist"
        onChange={onChange}
        options={[
          { value: 'whitelist', label: 'Whitelist (ALLOW)' },
          { value: 'blacklist', label: 'Blacklist (BLOCK)' },
        ]}
      />,
    );

    const select = screen.getByLabelText('Tipo (nivel de precedencia)');
    const options = await openOptions(user, select);
    expect(options.map((option) => option.dataset.value)).toEqual(['whitelist', 'blacklist']);
    // La opción vigente es la única marcada: el `Select` no guarda el valor en otro sitio.
    expect(options.map((option) => option.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
    ]);
    await closeOptions(user, select);
    await pickOption(user, select, 'whitelist');
    expect(onChange).toHaveBeenCalledWith('whitelist');
  });
});

describe('MultiSelect', () => {
  const options = ['lab-agent', 'sin agente', 'lab-demo'];

  it('sin selección muestra el marcador y no filtra', () => {
    render(
      <MultiSelect label="Protocolo" options={options} values={[]} onChange={() => undefined} />,
    );
    const box = screen.getByRole('combobox', { name: 'Protocolo' });
    expect(box).toHaveTextContent('Todos');
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('añade y quita valores sin perder el resto', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [values, setValues] = useState<readonly string[]>([]);
      return (
        <MultiSelect label="Protocolo" options={options} values={values} onChange={setValues} />
      );
    }

    render(<Harness />);
    await user.click(screen.getByRole('combobox', { name: 'Protocolo' }));
    const listbox = screen.getByRole('listbox', { name: 'Protocolo' });
    expect(listbox).toHaveAttribute('aria-multiselectable', 'true');
    await user.click(screen.getByRole('option', { name: /lab-agent/ }));
    expect(screen.getByRole('option', { name: /lab-agent/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Quitar lab-agent' }));
    expect(screen.getByRole('combobox', { name: 'Protocolo' })).toHaveTextContent('Todos');
  });

  it('cierra el desplegable con Escape', async () => {
    const user = userEvent.setup();
    render(
      <MultiSelect label="Dirección" options={options} values={[]} onChange={() => undefined} />,
    );

    const box = screen.getByRole('combobox', { name: 'Dirección' });
    await user.click(box);
    expect(screen.getByRole('listbox')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Toggle', () => {
  it('anuncia su estado con rol switch y alterna al pulsar', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle label="Habilitada" checked onChange={onChange} />);

    const toggle = screen.getByRole('switch', { name: 'Habilitada' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('no cambia cuando está deshabilitado', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Toggle
        label="Evidencia ML"
        checked={false}
        onChange={onChange}
        disabled
        help="sin bundle"
      />,
    );

    const toggle = screen.getByRole('switch', { name: 'Evidencia ML' });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('title', 'sin bundle');
    await user.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('declara los cuatro estados posibles', () => {
    const { rerender } = render(
      <Toggle label="Evidencia ML" checked={false} onChange={() => {}} />,
    );

    // Apagado interactivo.
    expect(screen.getByRole('switch', { name: 'Evidencia ML' })).toHaveAttribute(
      'data-state',
      'off',
    );
    // Encendido interactivo.
    rerender(<Toggle label="Evidencia ML" checked onChange={() => {}} />);
    expect(screen.getByRole('switch', { name: 'Evidencia ML' })).toHaveAttribute(
      'data-state',
      'on',
    );
    // Encendido no interactivo: el candado y el borde discontinuo lo dicen sin depender del color.
    rerender(<Toggle label="Evidencia ML" checked onChange={() => {}} disabled />);
    const locked = screen.getByRole('switch', { name: 'Evidencia ML' });
    expect(locked).toHaveAttribute('data-state', 'on-locked');
    expect(locked).toHaveTextContent('no disponible');
    // Apagado no interactivo.
    rerender(<Toggle label="Evidencia ML" checked={false} onChange={() => {}} disabled />);
    expect(screen.getByRole('switch', { name: 'Evidencia ML' })).toHaveAttribute(
      'data-state',
      'off-locked',
    );
  });

  it('no cambia el nombre accesible cuando está deshabilitado y publica el motivo', () => {
    render(
      <Toggle
        label="Evidencia ML"
        checked
        onChange={() => {}}
        disabled
        disabledReason="Sin bundle desplegado."
      />,
    );

    const toggle = screen.getByRole('switch', { name: 'Evidencia ML' });
    expect(toggle).toHaveAccessibleDescription('Sin bundle desplegado.');
  });
});

describe('RangeSlider', () => {
  it('impide que los extremos se crucen', () => {
    const changes: (readonly [number, number])[] = [];

    function Harness() {
      const [span, setSpan] = useState<readonly [number, number]>([2, 8]);
      return (
        <RangeSlider
          label="Intervalo (segundos desde el primer flujo)"
          min={0}
          max={10}
          value={span}
          onChange={(next) => {
            changes.push(next);
            setSpan(next);
          }}
        />
      );
    }

    render(<Harness />);
    // El inicio no puede pasar del fin: el control lo recorta antes de avisar.
    fireEvent.change(screen.getByLabelText('Intervalo (segundos desde el primer flujo): inicio'), {
      target: { value: '9' },
    });
    expect(changes[0]).toEqual([8, 8]);
    // El fin tampoco puede quedar por debajo del inicio.
    fireEvent.change(screen.getByLabelText('Intervalo (segundos desde el primer flujo): fin'), {
      target: { value: '1' },
    });
    expect(changes[1]).toEqual([8, 8]);
  });
});

describe('Radio', () => {
  it('marca la opción vigente y emite la elegida', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Radio
        legend="Ámbito"
        name="scope"
        options={['agent:lab-agent', 'any', 'otro']}
        value="any"
        onChange={onChange}
      />,
    );

    // `role="radiogroup"` y no un `fieldset`: el nombre del grupo no depende de un `legend` que
    // tendría que alojar el botón de ayuda.
    expect(screen.getByRole('radiogroup', { name: 'Ámbito' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'any' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'otro' }));
    expect(onChange).toHaveBeenCalledWith('otro');
  });

  it('la ayuda es el `?` compartido y no un `title` del legend', async () => {
    const user = userEvent.setup();
    render(
      <Radio
        legend="Ámbito"
        name="scope"
        options={['any']}
        value="any"
        onChange={() => undefined}
        help="agent:<nombre> se aplica en el namespace acreditado de ese agente."
      />,
    );

    expect(screen.getByText('Ámbito')).not.toHaveAttribute('title');
    const help = screen.getByRole('button', { name: 'Ayuda: Ámbito' });
    // El `?` abre el texto con foco además de con el ratón (lo hace el componente compartido).
    await user.click(help);
    expect(screen.getByRole('note')).toHaveTextContent('namespace acreditado');
  });
});

describe('Checkbox', () => {
  it('exige reconocimiento explícito: refleja el valor y no se marca solo', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Checkbox
        label="Confirmo que la regla cubre todo su ámbito"
        checked={false}
        onChange={onChange}
      />,
    );

    const box = screen.getByRole('checkbox', {
      name: 'Confirmo que la regla cubre todo su ámbito',
    });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
