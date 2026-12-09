/**
 * GENERADO AUTOMÁTICAMENTE — no editar a mano.
 *
 * Origen: src/aigate/api/openapi-v1.json (instantánea del contrato /api/v1).
 * Regenerar: npm run gen:api   Comprobar deriva: npm run check:api
 */

export interface paths {
    "/api/v1/confirmations/{confirmation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read Confirmation
         * @description Estado de una confirmación emitida, sin consumirla y sin su token.
         *
         *     Es una lectura pura: no valida el contexto de vuelta, no invalida nada y no escribe en el
         *     journal. La caducidad se publica como hecho observado (``expired``) sin transicionar el
         *     estado guardado —esa transición la hace ``confirm``—, de modo que preguntar «¿sigue viva?»
         *     no cambia la respuesta de la siguiente pregunta.
         */
        get: operations["read_confirmation_api_v1_confirmations__confirmation_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/enforcement/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Confirm
         * @description Consume la confirmación y envía una única petición idempotente.
         */
        post: operations["confirm_api_v1_enforcement_confirm_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/enforcement/prepare": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Prepare
         * @description Prepara la petición exacta y la persiste antes de cualquier envío.
         */
        post: operations["prepare_api_v1_enforcement_prepare_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/enforcement/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Status
         * @description Último estado conocido del helper. No ejecuta nada privilegiado.
         */
        get: operations["status_api_v1_enforcement_status_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/enforcement/status/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Refresh Status
         * @description Consulta el helper ahora (lectura privilegiada explícita).
         */
        post: operations["refresh_status_api_v1_enforcement_status_refresh_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/execution/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Execution Status
         * @description Identidad del contexto de ejecución observada ahora (solo lectura local).
         *
         *     Sin la ruta del registro: el cliente no necesita saber dónde vive el fichero del
         *     servidor para representar el estado.
         */
        get: operations["execution_status_api_v1_execution_status_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Operations
         * @description Historial de operaciones, con los estados de seguridad tal como se registraron.
         */
        get: operations["list_operations_api_v1_operations_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations/recoveries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Recoveries
         * @description Recuperaciones que la consola ya observó, en orden de journal (la más reciente primero).
         *
         *     Lectura pura: no consulta al helper, no reconcilia y no escribe. Un journal ausente es una
         *     lista vacía; uno ilegible se publica como tal (``unreadable``) en vez de fingir que no hubo
         *     ninguna recuperación.
         */
        get: operations["list_recoveries_api_v1_operations_recoveries_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations/{op_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read Operation
         * @description Una operación del journal, tal como quedó registrada.
         */
        get: operations["read_operation_api_v1_operations__op_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations/{op_id}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Resolve Operation
         * @description Resuelve una operación de resultado desconocido reenviando la MISMA petición.
         *
         *     No crea otra operación ni otro ``request_id``: reenvía la petición persistida, que el
         *     helper reconoce (``replayed``) o ejecuta una sola vez. Si otro proceso la está
         *     enviando ahora mismo, el conflicto es explícito; si ya estaba resuelta, la respuesta
         *     es la registrada y no se envía nada.
         */
        post: operations["resolve_operation_api_v1_operations__op_id__resolve_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/revisions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Revisions
         * @description Revisiones publicadas, la más reciente primero (con su digest y su cadena).
         */
        get: operations["list_revisions_api_v1_revisions_get"];
        put?: never;
        /**
         * Save Revision
         * @description Publica el borrador como revisión. Guardar nunca aplica nada.
         */
        post: operations["save_revision_api_v1_revisions_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/revisions/diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Diff
         * @description Diferencia entre dos referencias (``head``, ``draft``, ``empty`` o ``rNNNN``).
         */
        get: operations["diff_api_v1_revisions_diff_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/revisions/{revision_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read Revision */
        get: operations["read_revision_api_v1_revisions__revision_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/revisions/{revision_id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Restore Revision
         * @description Restaura una revisión en el borrador: ni la aplica ni la reenvía a nadie.
         */
        post: operations["restore_revision_api_v1_revisions__revision_id__restore_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create Rule
         * @description Alta en el borrador. Exige reconocimiento si la regla no declara selectores.
         */
        post: operations["create_rule_api_v1_rules_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules/draft": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Draft */
        get: operations["draft_api_v1_rules_draft_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Import Rules
         * @description Sustituye el borrador completo con las mismas precondiciones que una alta.
         */
        post: operations["import_rules_api_v1_rules_import_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules/schema": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Rules Schema
         * @description Qué puede ofrecer el editor: tipos, acciones, selectores y su tabla de límites.
         */
        get: operations["rules_schema_api_v1_rules_schema_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules/validate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Validate Rules Endpoint
         * @description Valida un conjunto de reglas sin tocar el almacén.
         */
        post: operations["validate_rules_endpoint_api_v1_rules_validate_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules/{rule_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Update Rule */
        put: operations["update_rule_api_v1_rules__rule_id__put"];
        post?: never;
        /** Delete Rule */
        delete: operations["delete_rule_api_v1_rules__rule_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/rules/{rule_id}/enabled": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Set Enabled */
        post: operations["set_enabled_api_v1_rules__rule_id__enabled_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Session
         * @description Emite la sesión local y el token CSRF que la acompaña.
         */
        get: operations["session_api_v1_session_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/simulation": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Simulate Draft
         * @description SIMULATE del borrador: impacto, plan y validación. Nunca aplica nada.
         */
        post: operations["simulate_draft_api_v1_simulation_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sources": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Sources */
        get: operations["list_sources_api_v1_sources_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sources/upload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Upload Source
         * @description Sube eventos E6. Límite y formato se comprueban en el servicio, no en el cliente.
         */
        post: operations["upload_source_api_v1_sources_upload_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/system/capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Capabilities
         * @description Qué puede hacer esta máquina, con los cinco estados del mandato.
         */
        get: operations["capabilities_api_v1_system_capabilities_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/system/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Health
         * @description Identidad y vitalidad de la instancia. Nunca toca el helper.
         */
        get: operations["health_api_v1_system_health_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/traffic/evidence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Evidence Of Decision
         * @description Evidencias de clasificación de un evento, resueltas en backend.
         */
        get: operations["evidence_of_decision_api_v1_traffic_evidence_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/traffic/monitor": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Monitor Traffic
         * @description MONITOR sobre una fuente publicada. Sin efectos de red: solo evaluación.
         */
        post: operations["monitor_traffic_api_v1_traffic_monitor_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/traffic/replay": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Replay
         * @description Fotograma de reproducción: el backend decide qué es visible en cada instante.
         */
        get: operations["replay_api_v1_traffic_replay_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/verification": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Run Verification
         * @description Verificación independiente: ejecuta las sondas del laboratorio y guarda evidencia.
         *
         *     Nunca se interpreta como «la política funciona»: el veredicto distingue bloqueo
         *     verificado, excepción verificada y estado inconcluso.
         */
        post: operations["run_verification_api_v1_verification_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/verification/evidence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Evidence
         * @description Evidencias registradas, separadas de su vigencia actual.
         */
        get: operations["list_evidence_api_v1_verification_evidence_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** Body_upload_source_api_v1_sources_upload_post */
        Body_upload_source_api_v1_sources_upload_post: {
            /**
             * File
             * Format: binary
             */
            file: string;
        };
        /**
         * CapabilitiesResponse
         * @description Foto de lo que esta máquina puede hacer ahora mismo.
         */
        CapabilitiesResponse: {
            /** Capabilities */
            capabilities: components["schemas"]["CapabilityItem"][];
            /** Platform */
            platform: string;
            /** Transport */
            transport: string;
        };
        /**
         * CapabilityItem
         * @description Responsabilidad dependiente del sistema, con su estado normalizado.
         */
        CapabilityItem: {
            /** Evidence */
            evidence?: {
                [key: string]: string;
            };
            /** Implementation */
            implementation: string;
            /** Name */
            name: string;
            /**
             * Reason
             * @default
             */
            reason: string;
            /**
             * State
             * @enum {string}
             */
            state: "implemented" | "available" | "unavailable" | "unsupported" | "unvalidated";
        };
        /**
         * ConfirmIn
         * @description Confirmación a consumir y el reconocimiento de que retira todas las reglas.
         */
        ConfirmIn: {
            /**
             * Acknowledge Removal
             * @default false
             */
            acknowledge_removal: boolean;
            /** Confirmation Id */
            confirmation_id: string;
        };
        /**
         * DraftOut
         * @description Borrador vigente del almacén, tal como lo publica el dominio.
         *
         *     ``head`` es la revisión vigente: es el valor que el cliente debe enviar como
         *     ``expected_head`` al guardar.
         */
        DraftOut: {
            /** Base */
            base?: string | null;
            /** Head */
            head?: string | null;
            /** Rules */
            rules?: {
                [key: string]: unknown;
            }[];
            /** Version */
            version: number;
        };
        /** EnabledIn */
        EnabledIn: {
            /** Enabled */
            enabled: boolean;
            /** Expected Version */
            expected_version?: number | null;
        };
        /**
         * EvidenceOut
         * @description Evidencias de un evento, con la identidad del MONITOR que las produjo.
         */
        EvidenceOut: {
            /** Classes */
            classes?: {
                [key: string]: string;
            }[];
            /** Event Id */
            event_id: string;
            /** Key */
            key?: {
                [key: string]: unknown;
            };
            /** Provenance */
            provenance?: {
                [key: string]: unknown;
            } | null;
        };
        /**
         * FrontendState
         * @description Coherencia del frontend compilado que sirve este proceso.
         */
        FrontendState: {
            /**
             * Api Version
             * @default
             */
            api_version: string;
            /**
             * Built At
             * @default
             */
            built_at: string;
            /**
             * Message
             * @default
             */
            message: string;
            /**
             * State
             * @enum {string}
             */
            state: "ok" | "missing" | "incompatible";
        };
        /** HTTPValidationError */
        HTTPValidationError: {
            /** Detail */
            detail?: components["schemas"]["ValidationError"][];
        };
        /**
         * HealthResponse
         * @description Identidad de la instancia que responde. La usa la consola y los lanzadores.
         */
        HealthResponse: {
            /**
             * Api Version
             * @description Versión del contrato HTTP, sin prefijo.
             */
            api_version: string;
            /** @description Estado del artefacto compilado servido en este origen. */
            frontend?: components["schemas"]["FrontendState"] | null;
            /**
             * Instance Id
             * @description Identidad de esta instancia del servidor.
             */
            instance_id: string;
            /**
             * Service
             * @default aigate
             * @constant
             */
            service: "aigate";
            /**
             * Started At
             * @description Instante de arranque, ISO 8601 UTC.
             */
            started_at: string;
            /**
             * Status
             * @default ok
             * @constant
             */
            status: "ok";
            /**
             * Uptime Seconds
             * @description Segundos desde el arranque.
             */
            uptime_seconds: number;
            /**
             * Version
             * @description Versión del paquete AIGate.
             */
            version: string;
        };
        /** ImportIn */
        ImportIn: {
            /**
             * Acknowledge Empty Selector
             * @default false
             */
            acknowledge_empty_selector: boolean;
            /** Expected Version */
            expected_version?: number | null;
            /** Rules */
            rules: {
                [key: string]: unknown;
            }[];
        };
        /**
         * IssueOut
         * @description Problema localizado en un campo concreto.
         */
        IssueOut: {
            /** Code */
            code: string;
            /** Field */
            field: string;
            /** Message */
            message: string;
            /** Related */
            related?: string[];
            /** Rule Id */
            rule_id?: string | null;
        };
        /**
         * MonitorIn
         * @description Petición de monitorización: la fuente la nombra el id publicado por la API.
         */
        MonitorIn: {
            /**
             * Manifest Agent
             * @default true
             */
            manifest_agent: boolean;
            /**
             * Ref
             * @default head
             */
            ref: string;
            /** Source Id */
            source_id: string;
            /**
             * Use Model
             * @default false
             */
            use_model: boolean;
        };
        /**
         * MonitorOut
         * @description Resultado del motor con su identidad de cálculo (clave de caché y vigencia).
         *
         *     Las decisiones son estructuras del motor: espejarlas campo a campo aquí sería una
         *     segunda definición del contrato de dominio, así que se publican tipadas como objetos
         *     con su identidad de cálculo explícita.
         */
        MonitorOut: {
            /** Counts */
            counts?: {
                [key: string]: number;
            };
            /** Decisions */
            decisions?: {
                [key: string]: unknown;
            }[];
            /** Facets */
            facets?: {
                [key: string]: string[];
            };
            /** Key */
            key?: {
                [key: string]: unknown;
            };
            /** Notes */
            notes?: string[];
            /** Provenance */
            provenance?: {
                [key: string]: unknown;
            } | null;
            /** Session */
            session?: {
                [key: string]: string;
            } | null;
        } & {
            [key: string]: unknown;
        };
        /**
         * MutationOut
         * @description Resultado de una mutación del borrador: nada surte efecto de red.
         */
        MutationOut: {
            draft: components["schemas"]["DraftOut"];
            /**
             * Rule Id
             * @default
             */
            rule_id: string;
        };
        /**
         * PrepareIn
         * @description Qué se quiere preparar y, si procede, sobre qué revisión guardada.
         */
        PrepareIn: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "apply" | "rollback" | "cleanup" | "rebind";
            /** Ref */
            ref?: string | null;
        };
        /**
         * ReplayOut
         * @description Fotograma de reproducción y la identidad del MONITOR que lo produjo.
         *
         *     ``position`` son segundos de la línea temporal histórica ya revelados; ``speed`` lo
         *     repite el servidor para que el cliente avance su reloj con el mismo factor.
         */
        ReplayOut: {
            /** Frame */
            frame?: {
                [key: string]: unknown;
            };
            /** Key */
            key?: {
                [key: string]: unknown;
            };
            /**
             * Position
             * @default 0
             */
            position: number;
            /**
             * Speed
             * @default 1
             */
            speed: number;
            /** Visible */
            visible?: {
                [key: string]: unknown;
            }[];
        };
        /** RestoreIn */
        RestoreIn: {
            /** Expected Head */
            expected_head?: string | null;
            /** Expected Version */
            expected_version?: number | null;
            /**
             * Message
             * @default
             */
            message: string;
        };
        /** RevisionOut */
        RevisionOut: {
            /** Revision */
            revision: {
                [key: string]: unknown;
            };
        };
        /** SaveIn */
        SaveIn: {
            /** Expected Head */
            expected_head?: string | null;
            /** Expected Version */
            expected_version?: number | null;
            /**
             * Message
             * @default
             */
            message: string;
        };
        /**
         * SaveOut
         * @description Revisión publicada. ``created`` falso significa que el borrador ya era esa revisión.
         */
        SaveOut: {
            /** Created */
            created: boolean;
            /** Revision */
            revision: {
                [key: string]: unknown;
            };
        };
        /**
         * SessionResponse
         * @description Token CSRF de la sesión recién emitida, para cabeceras de mutación.
         */
        SessionResponse: {
            /** Csrf Header */
            csrf_header: string;
            /** Csrf Token */
            csrf_token: string;
            /** Session Cookie */
            session_cookie: string;
        };
        /**
         * SimulationIn
         * @description Simulación del borrador; la fuente es opcional porque el plan no la necesita.
         */
        SimulationIn: {
            /**
             * Base
             * @default head
             */
            base: string;
            /**
             * Manifest Agent
             * @default true
             */
            manifest_agent: boolean;
            /** Source Id */
            source_id?: string | null;
            /**
             * Use Model
             * @default false
             */
            use_model: boolean;
        };
        /** SimulationOut */
        SimulationOut: {
            /**
             * At
             * @default
             */
            at: string;
            /** Impact */
            impact?: {
                [key: string]: unknown;
            } | null;
            /** Key */
            key?: {
                [key: string]: unknown;
            };
            /** Plan */
            plan?: {
                [key: string]: unknown;
            } | null;
            /** Validation */
            validation?: {
                [key: string]: unknown;
            } | null;
        } & {
            [key: string]: unknown;
        };
        /** SourceOut */
        SourceOut: {
            /**
             * Detail
             * @default
             */
            detail: string;
            /** Id */
            id: string;
            /** Kind */
            kind: string;
            /** Label */
            label: string;
        };
        /** ValidationError */
        ValidationError: {
            /** Location */
            loc: (string | number)[];
            /** Message */
            msg: string;
            /** Error Type */
            type: string;
        };
        /** ValidationOut */
        ValidationOut: {
            /** Errors */
            errors?: components["schemas"]["IssueOut"][];
            /** Ok */
            ok: boolean;
            /** Rules */
            rules?: {
                [key: string]: unknown;
            }[];
            /** Warnings */
            warnings?: components["schemas"]["IssueOut"][];
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    read_confirmation_api_v1_confirmations__confirmation_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                confirmation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    confirm_api_v1_enforcement_confirm_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfirmIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    prepare_api_v1_enforcement_prepare_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PrepareIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    status_api_v1_enforcement_status_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    refresh_status_api_v1_enforcement_status_refresh_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    execution_status_api_v1_execution_status_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    list_operations_api_v1_operations_get: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_recoveries_api_v1_operations_recoveries_get: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    read_operation_api_v1_operations__op_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                op_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    resolve_operation_api_v1_operations__op_id__resolve_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                op_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_revisions_api_v1_revisions_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    }[];
                };
            };
        };
    };
    save_revision_api_v1_revisions_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaveIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaveOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    diff_api_v1_revisions_diff_get: {
        parameters: {
            query: {
                old: string;
                new: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    read_revision_api_v1_revisions__revision_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                revision_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RevisionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    restore_revision_api_v1_revisions__revision_id__restore_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                revision_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RestoreIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RevisionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_rule_api_v1_rules_post: {
        parameters: {
            query?: {
                expected_version?: number | null;
                acknowledge_empty_selector?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    [key: string]: unknown;
                };
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MutationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    draft_api_v1_rules_draft_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DraftOut"];
                };
            };
        };
    };
    import_rules_api_v1_rules_import_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ImportIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MutationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    rules_schema_api_v1_rules_schema_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    validate_rules_endpoint_api_v1_rules_validate_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    [key: string]: unknown;
                }[];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ValidationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_rule_api_v1_rules__rule_id__put: {
        parameters: {
            query?: {
                expected_version?: number | null;
                acknowledge_empty_selector?: boolean;
            };
            header?: never;
            path: {
                rule_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    [key: string]: unknown;
                };
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MutationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_rule_api_v1_rules__rule_id__delete: {
        parameters: {
            query?: {
                expected_version?: number | null;
            };
            header?: never;
            path: {
                rule_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MutationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    set_enabled_api_v1_rules__rule_id__enabled_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                rule_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EnabledIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MutationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    session_api_v1_session_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionResponse"];
                };
            };
        };
    };
    simulate_draft_api_v1_simulation_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SimulationIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SimulationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_sources_api_v1_sources_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourceOut"][];
                };
            };
        };
    };
    upload_source_api_v1_sources_upload_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "multipart/form-data": components["schemas"]["Body_upload_source_api_v1_sources_upload_post"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourceOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    capabilities_api_v1_system_capabilities_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CapabilitiesResponse"];
                };
            };
        };
    };
    health_api_v1_system_health_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthResponse"];
                };
            };
        };
    };
    evidence_of_decision_api_v1_traffic_evidence_get: {
        parameters: {
            query: {
                event_id: string;
                /** @description Id publicado por /sources. */
                source_id: string;
                /** @description Revisión evaluada por MONITOR. */
                ref?: string;
                /** @description Nombra el perímetro registrado. */
                manifest_agent?: boolean;
                /** @description Score estadístico complementario. */
                use_model?: boolean;
                /** @description Huella de la fuente que el operador ya vio. */
                source_fingerprint?: string | null;
                /** @description Digest de la revisión que el operador ya vio. */
                ref_digest?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvidenceOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    monitor_traffic_api_v1_traffic_monitor_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MonitorIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MonitorOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    replay_api_v1_traffic_replay_get: {
        parameters: {
            query: {
                /** @description Segundos ya reproducidos. */
                offset?: number;
                /** @description Factor de avance que usa el cliente. */
                speed?: number;
                /** @description Id publicado por /sources. */
                source_id: string;
                /** @description Revisión evaluada por MONITOR. */
                ref?: string;
                /** @description Nombra el perímetro registrado. */
                manifest_agent?: boolean;
                /** @description Score estadístico complementario. */
                use_model?: boolean;
                /** @description Huella de la fuente que el operador ya vio. */
                source_fingerprint?: string | null;
                /** @description Digest de la revisión que el operador ya vio. */
                ref_digest?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReplayOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    run_verification_api_v1_verification_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    list_evidence_api_v1_verification_evidence_get: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
}
