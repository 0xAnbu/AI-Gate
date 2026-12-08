import styles from './Form.module.css';

export interface RadioProps {
  readonly legend: string;
  readonly options: readonly string[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly name: string;
  readonly help?: string;
}

/** Opciones excluyentes en fila (`st.radio(horizontal=True)`): `fieldset` con `radio` nativos. */
export function Radio({ legend, options, value, onChange, name, help }: RadioProps) {
  return (
    <fieldset className={styles.radioGroup}>
      <legend className={styles.radioLegend} title={help}>
        {legend}
      </legend>
      {options.map((option) => (
        <label key={option} className={styles.radioOption}>
          <input
            className={styles.radioInput}
            type="radio"
            name={name}
            value={option}
            checked={option === value}
            onChange={() => onChange(option)}
          />
          {option}
        </label>
      ))}
    </fieldset>
  );
}
