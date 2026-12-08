import { Card } from '../../components/ui/Card/Card';
import { Tabs } from '../../components/ui/Tabs/Tabs';
import { RevisionsPanel } from '../../features/rules/components/RevisionsPanel/RevisionsPanel';
import { RulesBoard } from '../../features/rules/components/RulesBoard/RulesBoard';
import { SimulationPanel } from '../../features/simulation/components/SimulationPanel/SimulationPanel';
import styles from './RulesPage.module.css';

/**
 * Vista de reglas: borrador, historial y simulación.
 *
 * Solo compone. Cada panel habla con el contrato a través de sus hooks y presenta
 * lo que el backend declara: la validación, los conflictos de versión y las
 * precondiciones son del backend, y aquí solo se muestran con su código y sus
 * campos. Nada de esta página aplica cambios en el sistema.
 */
export function RulesPage() {
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <p className="eyebrow">Política</p>
        <h1 className={styles.heroTitle}>Reglas y revisiones</h1>
        <p className={styles.heroSub}>
          El borrador se edita aquí y se publica como revisión. Publicar no aplica nada: el
          despliegue es una operación aparte, confirmada y verificada. La validación, los conflictos
          de versión y la obsolescencia de una simulación los declara el backend; esta pantalla los
          representa con su código.
        </p>
      </header>

      <Tabs
        label="Reglas, revisiones y simulación"
        items={[
          { id: 'draft', label: 'Borrador', content: <RulesBoard /> },
          { id: 'revisions', label: 'Revisiones', content: <RevisionsPanel /> },
          { id: 'simulation', label: 'Simulación', content: <SimulationPanel /> },
        ]}
      />

      <Card surface="plain" title="Qué no hace esta pantalla">
        <ul className={styles.notes}>
          <li>No decide si una regla es válida: el dominio responde con `code` y `fields`.</li>
          <li>
            No resuelve escrituras concurrentes: un cambio ajeno produce{' '}
            <code>409 revision_conflict</code> y hay que releer el borrador.
          </li>
          <li>
            No aplica ni revierte nada en el sistema: guardar una revisión no la despliega, y una
            regla sin selectores exige un reconocimiento explícito antes de aceptarse.
          </li>
        </ul>
      </Card>
    </div>
  );
}
