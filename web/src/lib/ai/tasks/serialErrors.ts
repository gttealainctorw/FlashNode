/**
 * Task 4 - Explain serial errors. FIRST a deterministic local classifier (works with no AI, no network): Guru Meditation
 * types, brownout, reset reasons (`rst:0x.. (NAME)`), `boot:` modes, "invalid header: 0xffffffff" (empty flash), "flash read
 * err", boot loops, watchdogs, PSRAM/partition/image problems and MicroPython tracebacks. Every diagnosis has Spanish and
 * English text plus stable i18n keys (`serialErrorDictionary`). THEN, optionally, the AI elaborates on top of that.
 */
import { AiError, isAbortError } from '../errors';
import { injectionSuspicions, injectionWarning, systemPrompt, untrusted } from '../prompt';
import { S } from '../schema';
import type { JsonSchema, Lang } from '../types';
import { clamp01, runStructured, t, type TaskContext, type TaskMeta } from './common';
import { parseTraceback, type ParsedTraceback } from './python';

export type Severity = 'error' | 'warn' | 'info';

interface Texts {
  readonly title: string;
  readonly body: string;
  readonly fixes: readonly string[];
}

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  /** Returns evidence lines when the rule matches, or undefined. */
  readonly match: (log: string, lines: readonly string[]) => string[] | undefined;
  readonly es: Texts;
  readonly en: Texts;
}

export interface SerialDiagnosis {
  readonly id: string;
  readonly severity: Severity;
  readonly title: string;
  readonly body: string;
  readonly fixes: readonly string[];
  readonly evidence: readonly string[];
  /** i18n keys: `ai.serial.<id>.title`, `.body`, `.fix.<n>`. */
  readonly keys: { readonly title: string; readonly body: string; readonly fixes: readonly string[] };
}

export interface SerialAnalysis {
  readonly diagnoses: readonly SerialDiagnosis[];
  readonly primary?: SerialDiagnosis;
  /** Number of boot banners (`rst:0x...`) seen in the log. */
  readonly resets: number;
  /** `esp32s3`, `esp32c3`... from the `ESP-ROM:` banner. */
  readonly chipHint?: string;
  readonly traceback?: ParsedTraceback;
}

const grep = (lines: readonly string[], re: RegExp, max = 3): string[] => lines.filter((l) => re.test(l)).slice(0, max).map((l) => l.trim().slice(0, 200));
const rx = (re: RegExp) => (_log: string, lines: readonly string[]): string[] | undefined => {
  const hit = grep(lines, re);
  return hit.length ? hit : undefined;
};

const guru = (type: string): ((log: string, lines: readonly string[]) => string[] | undefined) =>
  (_l, lines) => {
    const hit = grep(lines, new RegExp(`Guru Meditation Error:.*\\(${type}\\)|\\b${type}\\b.*exception`, 'i'));
    if (!hit.length) return undefined;
    return [...hit, ...grep(lines, /EXCVADDR\s*:\s*0x[0-9a-f]+/i, 1), ...grep(lines, /^\s*Backtrace:/i, 1)];
  };

const RULES: readonly Rule[] = [
  {
    id: 'guru-load-prohibited',
    severity: 'error',
    match: guru('LoadProhibited'),
    es: {
      title: 'Crash: lectura de memoria no válida (LoadProhibited)',
      body: 'El programa intentó LEER una dirección de memoria que no existe o no se puede usar. Si EXCVADDR es 0x00000000 casi siempre es un puntero nulo (algo que no se creó o ya se liberó).',
      fixes: ['Revisa que los objetos y punteros estén creados antes de usarlos.', 'Revisa los límites de arreglos y buffers.', 'Con el backtrace y el archivo .elf puedes ubicar la línea exacta (addr2line).', 'Si usas MicroPython y no escribiste código en C, reinstala el firmware: puede ser un fallo del firmware.'],
    },
    en: {
      title: 'Crash: invalid memory read (LoadProhibited)',
      body: 'The program tried to READ a memory address that does not exist or cannot be used. If EXCVADDR is 0x00000000 it is almost always a null pointer (something that was never created or was already freed).',
      fixes: ['Make sure objects and pointers are created before use.', 'Check array and buffer bounds.', 'With the backtrace and the .elf file you can find the exact line (addr2line).', 'With MicroPython and no C code of your own, reinstall the firmware: it may be a firmware bug.'],
    },
  },
  {
    id: 'guru-store-prohibited',
    severity: 'error',
    match: guru('StoreProhibited'),
    es: {
      title: 'Crash: escritura de memoria no válida (StoreProhibited)',
      body: 'El programa intentó ESCRIBIR en una dirección no permitida (puntero nulo, memoria ya liberada, o escribir en memoria de solo lectura).',
      fixes: ['Revisa punteros nulos o liberados antes de escribir.', 'No modifiques cadenas constantes (están en memoria de solo lectura).', 'Revisa los límites de arreglos y buffers.', 'Usa el backtrace con addr2line para encontrar la línea.'],
    },
    en: {
      title: 'Crash: invalid memory write (StoreProhibited)',
      body: 'The program tried to WRITE to a forbidden address (null or freed pointer, or writing to read-only memory).',
      fixes: ['Check for null or freed pointers before writing.', 'Do not modify constant strings (they live in read-only memory).', 'Check array and buffer bounds.', 'Use the backtrace with addr2line to find the line.'],
    },
  },
  {
    id: 'guru-instr-fetch-prohibited',
    severity: 'error',
    match: guru('InstrFetchProhibited'),
    es: {
      title: 'Crash: salto a una dirección no ejecutable (InstrFetchProhibited)',
      body: 'El procesador intentó ejecutar código desde una dirección no válida. Suele ser un puntero a función dañado, una pila corrupta o un desbordamiento de buffer.',
      fixes: ['Revisa los punteros a función y los callbacks.', 'Busca desbordamientos de buffer o de pila.', 'Aumenta el tamaño de pila de las tareas sospechosas.'],
    },
    en: {
      title: 'Crash: jump to a non-executable address (InstrFetchProhibited)',
      body: 'The CPU tried to run code from an invalid address. Usually a corrupted function pointer, a corrupted stack or a buffer overflow.',
      fixes: ['Check function pointers and callbacks.', 'Look for buffer or stack overflows.', 'Increase the stack size of suspicious tasks.'],
    },
  },
  {
    id: 'guru-illegal-instruction',
    severity: 'error',
    match: guru('IllegalInstruction'),
    es: {
      title: 'Crash: instrucción no válida (IllegalInstruction)',
      body: 'El procesador encontró algo que no es una instrucción válida. Causas típicas: firmware compilado para otro chip, flash dañada o a medio grabar, o una pila corrupta.',
      fixes: ['Comprueba que el firmware es para este chip exacto (ESP32, S3, C3…).', 'Borra la flash y vuelve a grabar todo el firmware.', 'Si ocurre al azar, revisa desbordamientos de pila.'],
    },
    en: {
      title: 'Crash: illegal instruction (IllegalInstruction)',
      body: 'The CPU hit something that is not a valid instruction. Typical causes: firmware built for another chip, damaged or half-written flash, or a corrupted stack.',
      fixes: ['Check that the firmware is for this exact chip (ESP32, S3, C3…).', 'Erase the flash and write the whole firmware again.', 'If it happens randomly, look for stack overflows.'],
    },
  },
  {
    id: 'guru-cache-disabled',
    severity: 'error',
    match: rx(/Cache disabled but cached memory region accessed/i),
    es: {
      title: 'Crash: código en flash ejecutado con la caché apagada',
      body: 'Una interrupción (o código) que vive en la flash se ejecutó mientras la flash estaba ocupada (por ejemplo al escribir en ella).',
      fixes: ['Marca las rutinas de interrupción con IRAM_ATTR.', 'Evita escribir en flash (NVS, archivos) desde interrupciones.'],
    },
    en: {
      title: 'Crash: flash code ran with the cache off',
      body: 'An interrupt (or code) stored in flash ran while the flash was busy (for example during a flash write).',
      fixes: ['Mark interrupt handlers with IRAM_ATTR.', 'Avoid flash writes (NVS, files) from interrupts.'],
    },
  },
  {
    id: 'guru-alignment',
    severity: 'error',
    match: guru('LoadStoreAlignment'),
    es: { title: 'Crash: acceso de memoria mal alineado (LoadStoreAlignment)', body: 'Se leyó o escribió un dato de 16 o 32 bits en una dirección que no está alineada.', fixes: ['Revisa conversiones de punteros y estructuras empaquetadas.', 'Copia con memcpy en vez de convertir el puntero.'] },
    en: { title: 'Crash: misaligned memory access (LoadStoreAlignment)', body: 'A 16- or 32-bit value was read or written at an address that is not aligned.', fixes: ['Check pointer casts and packed structures.', 'Copy with memcpy instead of casting the pointer.'] },
  },
  {
    id: 'guru-int-div-zero',
    severity: 'error',
    match: guru('IntegerDivideByZero'),
    es: { title: 'Crash: división entera entre cero', body: 'El código dividió un entero entre cero.', fixes: ['Comprueba el divisor antes de dividir.'] },
    en: { title: 'Crash: integer divide by zero', body: 'The code divided an integer by zero.', fixes: ['Check the divisor before dividing.'] },
  },
  {
    id: 'stack-overflow',
    severity: 'error',
    match: rx(/stack overflow in task|Stack canary watchpoint triggered|Stack smashing protect failure/i),
    es: { title: 'Desbordamiento de pila', body: 'Una tarea usó más pila de la que tiene asignada y dañó la memoria vecina.', fixes: ['Aumenta el tamaño de pila de esa tarea.', 'No pongas arreglos grandes en variables locales: usa memoria dinámica o estática.', 'Evita recursión profunda.'] },
    en: { title: 'Stack overflow', body: 'A task used more stack than it was given and damaged neighbouring memory.', fixes: ['Increase that task\'s stack size.', 'Do not put large arrays in local variables: use heap or static memory.', 'Avoid deep recursion.'] },
  },
  {
    id: 'brownout',
    severity: 'error',
    match: rx(/Brownout detector was triggered|BROWNOUT_RESET|BROWN_OUT/i),
    es: { title: 'Caída de voltaje (brownout)', body: 'La placa se reinició porque la alimentación bajó demasiado, normalmente al encender el Wi-Fi o el Bluetooth, que consumen picos de corriente.', fixes: ['Cambia el cable USB por uno corto y de buena calidad.', 'Conéctala directo a la computadora o a un cargador de buena potencia, no a un hub sin alimentación.', 'Si tienes motores, LEDs o sensores grandes, aliméntalos aparte.', 'Añade un capacitor (100–470 µF) cerca de la alimentación de la placa.'] },
    en: { title: 'Brownout (supply voltage dropped)', body: 'The board reset because the supply voltage dipped, usually when Wi-Fi or Bluetooth start and draw current peaks.', fixes: ['Use a short, good-quality USB cable.', 'Plug it straight into the computer or a decent charger, not into an unpowered hub.', 'Power motors, big LED strips or heavy sensors separately.', 'Add a capacitor (100–470 µF) near the board supply.'] },
  },
  {
    id: 'task-wdt',
    severity: 'error',
    match: rx(/Task watchdog got triggered|task_wdt:/i),
    es: { title: 'Watchdog de tarea: el programa se quedó bloqueado', body: 'Una tarea no cedió el procesador a tiempo (un bucle sin pausas o una espera larga) y el perro guardián reinició la placa.', fixes: ['Añade pausas en los bucles (time.sleep_ms / vTaskDelay).', 'No hagas esperas largas ni cálculos pesados sin ceder el control.', 'Si es MicroPython, evita bucles `while True` sin `time.sleep`.'] },
    en: { title: 'Task watchdog: the program got stuck', body: 'A task did not yield the CPU in time (a loop without pauses or a long wait) and the watchdog reset the board.', fixes: ['Add pauses inside loops (time.sleep_ms / vTaskDelay).', 'Avoid long waits or heavy computation without yielding.', 'In MicroPython avoid `while True` loops without `time.sleep`.'] },
  },
  {
    id: 'int-wdt',
    severity: 'error',
    match: rx(/Interrupt wdt timeout/i),
    es: { title: 'Watchdog de interrupciones', body: 'Las interrupciones estuvieron bloqueadas demasiado tiempo (una rutina de interrupción muy larga o con esperas).', fixes: ['Haz las rutinas de interrupción muy cortas.', 'No uses delay, Serial ni Wi-Fi dentro de una interrupción.'] },
    en: { title: 'Interrupt watchdog', body: 'Interrupts were blocked for too long (an interrupt handler that is too long or waits).', fixes: ['Keep interrupt handlers very short.', 'Do not use delay, Serial or Wi-Fi inside an interrupt.'] },
  },
  {
    id: 'watchdog-reset',
    severity: 'warn',
    match: rx(/rst:0x[0-9a-f]+\s*\([A-Z0-9_]*WDT[A-Z0-9_]*\)/i),
    es: { title: 'Reinicio por watchdog', body: 'La placa se reinició porque un perro guardián (watchdog) no fue atendido a tiempo: el programa se bloqueó.', fixes: ['Busca bucles sin pausas o esperas muy largas.', 'Mira las líneas anteriores al reinicio para ver qué hacía el programa.'] },
    en: { title: 'Watchdog reset', body: 'The board reset because a watchdog timer was not serviced in time: the program hung.', fixes: ['Look for loops without pauses or very long waits.', 'Read the lines before the reset to see what the program was doing.'] },
  },
  {
    id: 'abort-assert',
    severity: 'error',
    match: rx(/abort\(\) was called at PC|assert failed:/i),
    es: { title: 'El programa abortó (abort / assert)', body: 'Una comprobación interna falló y el programa se detuvo a propósito. El mensaje anterior suele decir qué comprobación fue.', fixes: ['Lee la línea "assert failed" o el error justo antes del abort.', 'Revisa los parámetros que pasas a esa función.'] },
    en: { title: 'The program aborted (abort / assert)', body: 'An internal check failed and the program stopped on purpose. The message just before usually says which check.', fixes: ['Read the "assert failed" line or the error right before the abort.', 'Check the parameters you pass to that function.'] },
  },
  {
    id: 'heap-memory',
    severity: 'error',
    match: rx(/CORRUPT HEAP|heap_caps_malloc.*(failed|NULL)|Failed to allocate|memory allocation failed|alloc(ation)? failed|out of memory/i),
    es: { title: 'Problema de memoria RAM', body: 'Se agotó la memoria o el montón (heap) se corrompió, por ejemplo al escribir fuera de un buffer o por usar demasiados objetos grandes.', fixes: ['Libera objetos que no uses y reduce el tamaño de los buffers.', 'En MicroPython llama a gc.collect() y evita construir cadenas grandes.', 'Si la placa tiene PSRAM, actívala en el firmware.', 'Busca escrituras fuera de los límites de arreglos.'] },
    en: { title: 'RAM / heap problem', body: 'Memory ran out or the heap got corrupted, for example by writing outside a buffer or by using too many large objects.', fixes: ['Free objects you no longer use and shrink buffers.', 'In MicroPython call gc.collect() and avoid building big strings.', 'If the board has PSRAM, enable it in the firmware.', 'Look for out-of-bounds writes.'] },
  },
  {
    id: 'empty-flash',
    severity: 'error',
    match: rx(/invalid header:\s*0xffffffff/i),
    es: { title: 'La flash está vacía (invalid header: 0xffffffff)', body: 'El arranque de la placa no encontró ningún programa: la memoria está borrada o el firmware se grabó en una dirección equivocada.', fixes: ['Graba el firmware completo.', 'Comprueba que el bootloader se grabó en la dirección que corresponde a ese chip (varía entre ESP32, S3, C3, C6…).', 'Si grabaste solo una parte (app), falta el bootloader o la tabla de particiones.'] },
    en: { title: 'Flash is empty (invalid header: 0xffffffff)', body: 'The boot ROM found no program: the memory is erased or the firmware was written to the wrong address.', fixes: ['Write the complete firmware.', 'Check that the bootloader was written to the address that matches this chip (it differs between ESP32, S3, C3, C6…).', 'If you wrote only part of it (app), the bootloader or partition table is missing.'] },
  },
  {
    id: 'invalid-header',
    severity: 'error',
    match: (_l, lines) => {
      const hit = lines.filter((l) => /invalid header:\s*0x(?!f{8}\b)[0-9a-f]+/i.test(l)).slice(0, 3);
      return hit.length ? hit.map((l) => l.trim().slice(0, 200)) : undefined;
    },
    es: { title: 'Imagen de arranque no válida (invalid header)', body: 'Lo que hay en la flash no parece un firmware de este chip: dirección equivocada, firmware de otro chip o grabado incompleto/dañado.', fixes: ['Borra la flash y graba el firmware completo de nuevo.', 'Verifica que el firmware es para este chip.', 'Comprueba la dirección de grabación del bootloader.'] },
    en: { title: 'Invalid boot image (invalid header)', body: 'What is in flash does not look like firmware for this chip: wrong address, firmware for another chip, or an incomplete/damaged write.', fixes: ['Erase the flash and write the complete firmware again.', 'Check that the firmware is for this chip.', 'Check the bootloader write address.'] },
  },
  {
    id: 'flash-read-err',
    severity: 'error',
    match: rx(/flash read err/i),
    es: { title: 'Error al leer la flash', body: 'La placa no puede leer su memoria flash al arrancar: mala conexión, flash dañada, modo de flash equivocado o alimentación insuficiente.', fixes: ['Prueba otro cable y otro puerto USB.', 'Vuelve a grabar con otro modo de flash (DIO en vez de QIO) y menor velocidad.', 'Si la placa es de origen dudoso, revisa que la flash sea real (detector de flash falsa).', 'Revisa que ningún pin de flash (GPIO 6–11 en ESP32) esté conectado a algo.'] },
    en: { title: 'Flash read error', body: 'The board cannot read its flash at boot: bad contact, damaged flash, wrong flash mode or insufficient power.', fixes: ['Try another cable and USB port.', 'Write again with another flash mode (DIO instead of QIO) and a lower speed.', 'If the board is of doubtful origin, check the flash is genuine (fake-flash detector).', 'Make sure no flash pin (GPIO 6–11 on ESP32) is wired to anything.'] },
  },
  {
    id: 'download-mode',
    severity: 'warn',
    match: rx(/boot:0x[0-9a-f]+\s*\(DOWNLOAD(?:_BOOT)?[^)]*\)|waiting for download/i),
    es: { title: 'La placa está en modo de descarga', body: 'Arrancó con el pin BOOT (GPIO0) a nivel bajo, así que espera un firmware en vez de ejecutar el programa.', fixes: ['Suelta el botón BOOT y pulsa EN (reset).', 'Revisa que GPIO0 no esté conectado a GND ni a un botón atascado.'] },
    en: { title: 'The board is in download mode', body: 'It started with the BOOT pin (GPIO0) held low, so it waits for firmware instead of running your program.', fixes: ['Release the BOOT button and press EN (reset).', 'Check that GPIO0 is not tied to GND or a stuck button.'] },
  },
  {
    id: 'chip-revision',
    severity: 'error',
    match: rx(/Image requires chip rev|requires chip revision|chip revision.*(too|not)|min_rev/i),
    es: { title: 'Firmware para otra revisión del chip', body: 'El firmware exige una revisión del chip distinta (más nueva) de la que tiene esta placa.', fixes: ['Usa un firmware compilado para tu revisión (consulta la revisión en los datos de la placa).', 'Si compilas tú, ajusta la revisión mínima del chip en la configuración.'] },
    en: { title: 'Firmware for another chip revision', body: 'The firmware requires a (newer) chip revision than this board has.', fixes: ['Use firmware built for your revision (see the revision in the board data).', 'If you build it yourself, lower the minimum chip revision in the config.'] },
  },
  {
    id: 'no-bootable-app',
    severity: 'error',
    match: rx(/No bootable app partitions|Invalid partition table|partition table.*(invalid|not found|corrupt)/i),
    es: { title: 'No hay aplicación arrancable en la tabla de particiones', body: 'El bootloader no encontró una aplicación válida o la tabla de particiones está dañada o en otra dirección.', fixes: ['Graba el firmware completo (bootloader, tabla de particiones y aplicación).', 'Verifica las direcciones de cada archivo (archivo flasher_args.json).'] },
    en: { title: 'No bootable app in the partition table', body: 'The bootloader found no valid application, or the partition table is damaged or at another address.', fixes: ['Write the complete firmware (bootloader, partition table and application).', 'Verify the address of each file (flasher_args.json).'] },
  },
  {
    id: 'image-checksum',
    severity: 'error',
    match: rx(/Checksum failed|image hash.*(fail|mismatch)|esp_image:.*(invalid|segment length|unexpected)/i),
    es: { title: 'La imagen grabada está dañada', body: 'La suma de verificación del firmware no coincide: el grabado se interrumpió o hubo errores de comunicación.', fixes: ['Vuelve a grabar con una velocidad menor.', 'Prueba otro cable USB.'] },
    en: { title: 'The written image is damaged', body: 'The firmware checksum does not match: the write was interrupted or the link had errors.', fixes: ['Write again at a lower speed.', 'Try another USB cable.'] },
  },
  {
    id: 'flash-size-mismatch',
    severity: 'error',
    match: rx(/Detected size\(\d+k\) smaller than the size in the binary image header/i),
    es: { title: 'El firmware es para una flash más grande', body: 'El firmware dice que la placa tiene más flash de la que realmente detecta.', fixes: ['Usa un firmware para el tamaño de flash real de tu placa.', 'Si compilas tú, ajusta el tamaño de flash en la configuración.', 'Si la placa promete más flash de la real, puede ser una flash falsa.'] },
    en: { title: 'Firmware is for a bigger flash', body: 'The firmware says the board has more flash than is actually detected.', fixes: ['Use firmware for the real flash size of your board.', 'If you build it yourself, set the flash size in the config.', 'If the board promises more flash than it has, it may be a fake flash.'] },
  },
  {
    id: 'psram-missing',
    severity: 'error',
    match: rx(/PSRAM ID read error|PSRAM chip is not connected|psram.*(not found|init(ialization)? fail)/i),
    es: { title: 'No se encuentra la PSRAM', body: 'El firmware espera memoria PSRAM, pero la placa no la tiene o está en otro modo (quad u octal).', fixes: ['Usa un firmware sin PSRAM, o para tu variante de placa.', 'Si compilas tú, desactiva la PSRAM o elige el modo correcto (quad/octal).'] },
    en: { title: 'PSRAM not found', body: 'The firmware expects PSRAM but the board does not have it, or it is in another mode (quad or octal).', fixes: ['Use firmware without PSRAM, or for your board variant.', 'If you build it yourself, turn PSRAM off or pick the right mode (quad/octal).'] },
  },
  {
    id: 'wifi-fail',
    severity: 'warn',
    match: rx(/wifi:.*(AUTH_EXPIRE|4WAY_HANDSHAKE_TIMEOUT|no AP found|auth fail|handshake timeout)|Wifi (Internal|Not Started|Unknown) Error/i),
    es: { title: 'No se pudo conectar al Wi-Fi', body: 'La placa no logró unirse a la red: nombre o clave incorrectos, red fuera de alcance, o red de 5 GHz.', fixes: ['Revisa el nombre (SSID) y la clave, con mayúsculas y minúsculas.', 'Casi todos los ESP32 solo usan 2,4 GHz (el ESP32-C5 también 5 GHz): usa una red de 2,4 GHz.', 'En MicroPython activa la interfaz antes: wlan.active(True).', 'Acércate al router.'] },
    en: { title: 'Could not join Wi-Fi', body: 'The board could not join the network: wrong name or password, network out of range, or a 5 GHz network.', fixes: ['Check the name (SSID) and password, case-sensitive.', 'Most ESP32 chips are 2.4 GHz only (the ESP32-C5 also does 5 GHz): use a 2.4 GHz network.', 'In MicroPython activate the interface first: wlan.active(True).', 'Move closer to the router.'] },
  },
];

// ---------------------------------------------------------------------------------------------
// Garbled output, boot loops, reset reasons, tracebacks (need more than a regex)
// ---------------------------------------------------------------------------------------------

const GARBLED: Rule = {
  id: 'garbled-output',
  severity: 'warn',
  match: (log) => {
    const sample = log.slice(-1500);
    if (sample.length < 40) return undefined;
    let bad = 0;
    for (const ch of sample) {
      const c = ch.codePointAt(0)!;
      if (ch === '�' || (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 27)) bad++;
    }
    return bad / sample.length > 0.25 ? [`${Math.round((bad / sample.length) * 100)}% of the last characters are not printable`] : undefined;
  },
  es: { title: 'Texto ilegible: velocidad del monitor incorrecta', body: 'Los caracteres raros suelen significar que el monitor y la placa usan velocidades (baudios) distintas.', fixes: ['Pon el monitor a 115200 baudios.', 'Si el programa usa otra velocidad, ajusta el monitor a esa.', 'En ESP8266 el arranque se imprime a 74880 baudios.'] },
  en: { title: 'Unreadable text: wrong monitor speed', body: 'Strange characters usually mean the monitor and the board use different speeds (baud rates).', fixes: ['Set the monitor to 115200 baud.', 'If the program uses another speed, set the monitor to that.', 'On ESP8266 the boot messages are printed at 74880 baud.'] },
};

const BOOT_LOOP: Rule = {
  id: 'boot-loop',
  severity: 'error',
  match: (log, lines) => {
    const resets = lines.filter((l) => /rst:0x[0-9a-f]+/i.test(l)).length;
    const ets = lines.filter((l) => /ets_main\.c/.test(l)).length;
    if (resets >= 3 || ets >= 2) return [`${resets} resets seen${ets ? `, ets_main.c x${ets}` : ''}`, ...grep(lines, /rst:0x[0-9a-f]+/i, 2)];
    void log;
    return undefined;
  },
  es: { title: 'La placa se reinicia una y otra vez (bucle de arranque)', body: 'Arranca, falla y vuelve a arrancar. La causa está en el primer mensaje de error de cada vuelta (crash, brownout, flash vacía…).', fixes: ['Mira la primera línea de error de cada ciclo y sigue esa pista.', 'Borra la flash y graba de nuevo el firmware completo.', 'Prueba otro cable USB y otro puerto.', 'Desconecta todo lo que tengas conectado a los pines.'] },
  en: { title: 'The board keeps restarting (boot loop)', body: 'It starts, fails and starts again. The cause is the first error message of each cycle (crash, brownout, empty flash…).', fixes: ['Read the first error line of each cycle and follow that clue.', 'Erase the flash and write the complete firmware again.', 'Try another USB cable and port.', 'Disconnect everything wired to the pins.'] },
};

const RESET_REASON: Rule = {
  id: 'reset-reason',
  severity: 'info',
  match: (_l, lines) => {
    const hit = grep(lines, /rst:0x[0-9a-f]+\s*\(([A-Z0-9_]+)\)/i, 1);
    return hit.length ? hit : undefined;
  },
  es: { title: 'Motivo del último reinicio', body: 'La línea "rst:" dice por qué reinició: POWERON = se encendió, SW = el programa pidió reiniciar, DEEPSLEEP = despertó del sueño profundo, EXT = botón EN.', fixes: ['Si no esperabas el reinicio, busca errores justo antes de esta línea.'] },
  en: { title: 'Reason for the last reset', body: 'The "rst:" line says why it restarted: POWERON = powered on, SW = the program asked to restart, DEEPSLEEP = woke from deep sleep, EXT = EN button.', fixes: ['If you did not expect the reset, look for errors just before this line.'] },
};

const BACKTRACE: Rule = {
  id: 'backtrace',
  severity: 'info',
  match: rx(/^\s*Backtrace:\s*0x/i),
  es: { title: 'Hay un backtrace con direcciones', body: 'Las direcciones 0x… indican qué funciones se estaban ejecutando cuando falló.', fixes: ['Conviértelas en líneas de código con addr2line y el archivo .elf de tu compilación (o con idf.py monitor).'] },
  en: { title: 'There is a backtrace with addresses', body: 'The 0x… addresses show which functions were running when it failed.', fixes: ['Turn them into source lines with addr2line and the .elf file of your build (or with idf.py monitor).'] },
};

function tracebackDiagnosis(tb: ParsedTraceback, log: string): { id: string; severity: Severity; es: Texts; en: Texts; evidence: string[] } {
  const loc = tb.userFrame ? `${tb.userFrame.file}:${tb.userFrame.line}` : '';
  const evidence = [`${tb.errorType}${tb.message ? `: ${tb.message}` : ''}`, ...(loc ? [loc] : [])];
  const where = (es: boolean): string => (loc ? (es ? ` (cerca de ${loc})` : ` (near ${loc})`) : '');
  const msg = tb.message;
  const errno = /\b(ENODEV|ETIMEDOUT|EHOSTUNREACH|ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOMEM|EADDRINUSE|ENOENT|EIO|EEXIST|ENOSPC|EBUSY|EINVAL)\b/.exec(msg)?.[1];
  const make = (id: string, severity: Severity, es: Texts, en: Texts) => ({ id, severity, es, en, evidence });
  switch (tb.errorType) {
    case 'SyntaxError':
    case 'IndentationError':
      return make('mp-syntax', 'error', { title: 'Error de sintaxis en el programa', body: `Python no puede leer el código${where(true)}: falta o sobra algo (dos puntos, paréntesis, sangría).`, fixes: ['Revisa la línea indicada y la anterior.', 'Usa solo espacios para sangrar, nunca mezcles con tabuladores.'] }, { title: 'Syntax error in the program', body: `Python cannot read the code${where(false)}: something is missing or extra (colon, parenthesis, indentation).`, fixes: ['Check the indicated line and the one before it.', 'Indent with spaces only; do not mix tabs.'] });
    case 'ImportError':
    case 'ModuleNotFoundError':
      return make('mp-import', 'error', { title: 'No se encuentra un módulo', body: `El programa importa algo que no está en la placa${where(true)}.`, fixes: ['Sube la librería a la carpeta /lib de la placa (FlashNode puede instalarla desde micropython-lib).', 'Revisa que el nombre del módulo esté bien escrito.', 'Comprueba que tu firmware incluye ese módulo.'] }, { title: 'A module cannot be found', body: `The program imports something that is not on the board${where(false)}.`, fixes: ['Upload the library to the board\'s /lib folder (FlashNode can install it from micropython-lib).', 'Check the module name spelling.', 'Check that your firmware includes that module.'] });
    case 'NameError':
      return make('mp-name', 'error', { title: 'Nombre no definido', body: `El código usa una variable o función que no existe${where(true)}: error de escritura o falta un import.`, fixes: ['Revisa mayúsculas y minúsculas del nombre.', 'Comprueba que lo definiste o importaste antes de usarlo.'] }, { title: 'Name not defined', body: `The code uses a variable or function that does not exist${where(false)}: a typo or a missing import.`, fixes: ['Check the capitalization of the name.', 'Make sure it is defined or imported before use.'] });
    case 'AttributeError':
      return make('mp-attribute', 'error', { title: 'Atributo o función que no existe', body: `El objeto no tiene esa función o propiedad${where(true)}. MicroPython tiene una API más pequeña que Python o que otra versión del firmware.`, fixes: ['Revisa la documentación de MicroPython de tu versión.', 'Comprueba que usas el firmware correcto para esa librería.'] }, { title: 'Attribute or function does not exist', body: `The object has no such function or property${where(false)}. MicroPython has a smaller API than Python or than another firmware version.`, fixes: ['Check the MicroPython docs for your version.', 'Make sure you use the right firmware for that library.'] });
    case 'MemoryError':
      return make('mp-memory', 'error', { title: 'Se acabó la memoria', body: `MicroPython se quedó sin RAM${where(true)}.`, fixes: ['Llama a gc.collect() y reduce el tamaño de buffers y listas.', 'Evita crear cadenas grandes con + en bucles.', 'Convierte librerías grandes a .mpy.'] }, { title: 'Out of memory', body: `MicroPython ran out of RAM${where(false)}.`, fixes: ['Call gc.collect() and shrink buffers and lists.', 'Avoid building big strings with + in loops.', 'Convert large libraries to .mpy.'] });
    case 'KeyboardInterrupt':
      return make('mp-interrupt', 'info', { title: 'Programa detenido con Ctrl-C', body: 'El programa se interrumpió desde el teclado o desde FlashNode; no es un fallo.', fixes: ['Ejecútalo otra vez cuando quieras.'] }, { title: 'Program stopped with Ctrl-C', body: 'The program was interrupted from the keyboard or from FlashNode; it is not a fault.', fixes: ['Run it again when you want.'] });
    case 'OSError': {
      if (/Wifi (Internal|Not Started|Unknown)/i.test(msg)) {
        return make('mp-wifi-radio', 'error', { title: 'El Wi-Fi no está activado', body: `La interfaz Wi-Fi no estaba lista${where(true)}.`, fixes: ['Activa la interfaz antes: wlan = network.WLAN(network.STA_IF); wlan.active(True).', 'Espera un momento y reintenta; si persiste, reinicia la placa.'] }, { title: 'Wi-Fi is not enabled', body: `The Wi-Fi interface was not ready${where(false)}.`, fixes: ['Activate the interface first: wlan = network.WLAN(network.STA_IF); wlan.active(True).', 'Wait a moment and retry; if it persists, reset the board.'] });
      }
      switch (errno) {
        case 'ENODEV':
        case 'EIO':
          return make('mp-device-bus', 'error', { title: 'No responde el dispositivo (I2C/SPI)', body: `La placa no encontró el sensor o pantalla en el bus${where(true)}.`, fixes: ['Revisa los cables (SDA, SCL, alimentación y tierra).', 'Escanea el bus I2C para ver qué direcciones responden.', 'Comprueba que los pines elegidos son los correctos para tu placa.'] }, { title: 'The device does not respond (I2C/SPI)', body: `The board did not find the sensor or display on the bus${where(false)}.`, fixes: ['Check the wiring (SDA, SCL, power and ground).', 'Scan the I2C bus to see which addresses answer.', 'Check that the pins you chose are right for your board.'] });
        case 'ETIMEDOUT':
        case 'EHOSTUNREACH':
        case 'ECONNRESET':
        case 'ECONNREFUSED':
        case 'ECONNABORTED':
          return make('mp-network', 'error', { title: 'Falla de red', body: `No se pudo comunicar con el servidor${where(true)}: sin Wi-Fi, dirección equivocada o servidor apagado.`, fixes: ['Comprueba que la placa tiene Wi-Fi (wlan.isconnected()).', 'Revisa la dirección y el puerto del servidor.', 'Reintenta con una pausa: las redes fallan a veces.'] }, { title: 'Network failure', body: `Could not talk to the server${where(false)}: no Wi-Fi, wrong address or server down.`, fixes: ['Check the board has Wi-Fi (wlan.isconnected()).', 'Check the server address and port.', 'Retry after a pause: networks fail sometimes.'] });
        case 'ENOENT':
          return make('mp-file-missing', 'error', { title: 'Archivo o carpeta no encontrado', body: `El programa abre un archivo que no está en la placa${where(true)}.`, fixes: ['Sube el archivo con el administrador de archivos.', 'Revisa la ruta (empieza con / y distingue mayúsculas).'] }, { title: 'File or folder not found', body: `The program opens a file that is not on the board${where(false)}.`, fixes: ['Upload the file with the file manager.', 'Check the path (starts with / and is case-sensitive).'] });
        case 'ENOSPC':
          return make('mp-disk-full', 'error', { title: 'La memoria de archivos está llena', body: 'No queda espacio en el sistema de archivos de la placa.', fixes: ['Borra archivos que no uses.', 'Revisa el espacio libre en el administrador de archivos.'] }, { title: 'File storage is full', body: 'No space is left on the board\'s file system.', fixes: ['Delete files you do not use.', 'Check the free space in the file manager.'] });
        case 'ENOMEM':
          return make('mp-memory', 'error', { title: 'Se acabó la memoria', body: `MicroPython se quedó sin RAM${where(true)}.`, fixes: ['Llama a gc.collect() y reduce buffers.', 'Cierra sockets y archivos que no uses.'] }, { title: 'Out of memory', body: `MicroPython ran out of RAM${where(false)}.`, fixes: ['Call gc.collect() and shrink buffers.', 'Close sockets and files you do not use.'] });
        case 'EADDRINUSE':
          return make('mp-addr-in-use', 'error', { title: 'El puerto de red ya está en uso', body: `Otro socket usa ese puerto${where(true)}.`, fixes: ['Cierra el socket anterior o reinicia la placa.', 'Usa sock.setsockopt para reutilizar la dirección.'] }, { title: 'Network port already in use', body: `Another socket uses that port${where(false)}.`, fixes: ['Close the previous socket or reset the board.', 'Use sock.setsockopt to reuse the address.'] });
        default:
          return make('mp-oserror', 'error', { title: 'Error del sistema (OSError)', body: `Falló una operación con el hardware, un archivo o la red${where(true)}: ${msg || 'sin detalle'}.`, fixes: ['Mira el código de error entre corchetes y el nombre que lo sigue.', 'Revisa cables, pines y conexiones del elemento que usa esa línea.'] }, { title: 'System error (OSError)', body: `An operation with hardware, a file or the network failed${where(false)}: ${msg || 'no detail'}.`, fixes: ['Read the error code in brackets and the name after it.', 'Check wiring, pins and connections of whatever that line uses.'] });
      }
    }
    case 'ValueError':
    case 'TypeError':
      return make('mp-argument', 'error', { title: `Valor o tipo incorrecto (${tb.errorType})`, body: `Se pasó a una función un valor o tipo que no acepta${where(true)}: ${msg || 'sin detalle'}.`, fixes: ['Revisa los argumentos de esa línea (números de pin, tipos, rangos).', 'Si dice "invalid pin", ese número de pin no existe o no sirve para esa función en tu chip.'] }, { title: `Wrong value or type (${tb.errorType})`, body: `A function received a value or type it does not accept${where(false)}: ${msg || 'no detail'}.`, fixes: ['Check the arguments on that line (pin numbers, types, ranges).', 'If it says "invalid pin", that pin number does not exist or is not valid for that function on your chip.'] });
    default:
      void log;
      return make('mp-error', 'error', { title: `Error de MicroPython: ${tb.errorType || 'excepción'}`, body: `El programa lanzó una excepción${where(true)}${msg ? `: ${msg}` : ''}.`, fixes: ['Lee la última línea del traceback: dice el tipo de error.', 'Ve a la línea indicada del archivo y revisa lo que hace.'] }, { title: `MicroPython error: ${tb.errorType || 'exception'}`, body: `The program raised an exception${where(false)}${msg ? `: ${msg}` : ''}.`, fixes: ['Read the last line of the traceback: it names the error type.', 'Go to the indicated line of the file and check what it does.'] });
  }
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

function toDiagnosis(id: string, severity: Severity, es: Texts, en: Texts, evidence: readonly string[], lang: Lang): SerialDiagnosis {
  const x = lang === 'es' ? es : en;
  return {
    id,
    severity,
    title: x.title,
    body: x.body,
    fixes: x.fixes,
    evidence,
    keys: { title: `ai.serial.${id}.title`, body: `ai.serial.${id}.body`, fixes: x.fixes.map((_, i) => `ai.serial.${id}.fix.${i}`) },
  };
}

/** Pure, local classification of a serial log tail. No AI, no network. */
export function classifySerialLog(logTail: string, lang: Lang = 'es'): SerialAnalysis {
  const log = logTail.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n'); // strip ANSI colours
  const lines = log.split('\n');
  const found: { d: SerialDiagnosis; first: number }[] = [];
  const firstLine = (evidence: readonly string[]): number => {
    const e = evidence[0];
    if (!e) return Number.MAX_SAFE_INTEGER;
    const i = lines.findIndex((l) => l.includes(e.slice(0, 40)));
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  for (const rule of [...RULES, GARBLED, BOOT_LOOP, RESET_REASON, BACKTRACE]) {
    const ev = rule.match(log, lines);
    if (ev) found.push({ d: toDiagnosis(rule.id, rule.severity, rule.es, rule.en, ev, lang), first: firstLine(ev) });
  }
  const traceback = parseTraceback(log.includes('Traceback (most recent call last)') ? log : '');
  if (traceback && traceback.errorType) {
    const r = tracebackDiagnosis(traceback, log);
    found.push({ d: toDiagnosis(r.id, r.severity, r.es, r.en, r.evidence, lang), first: firstLine(r.evidence) });
  }
  // A GENERIC loop/reset note adds nothing when a specific cause exists.
  const specific = found.some((f) => f.d.severity === 'error' && f.d.id !== 'boot-loop');
  const kept = found.filter((f) => !(f.d.id === 'watchdog-reset' && found.some((x) => x.d.id === 'task-wdt' || x.d.id === 'int-wdt')) && !(f.d.id === 'reset-reason' && specific));
  kept.sort((a, b) => SEVERITY_ORDER[a.d.severity] - SEVERITY_ORDER[b.d.severity] || a.first - b.first);
  const diagnoses = kept.map((k) => k.d);
  const chipHint = /ESP-ROM:(esp32[a-z0-9]*)-/i.exec(log)?.[1]?.toLowerCase();
  return {
    diagnoses,
    ...(diagnoses[0] ? { primary: diagnoses[0] } : {}),
    resets: lines.filter((l) => /rst:0x[0-9a-f]+/i.test(l)).length,
    ...(chipHint ? { chipHint } : {}),
    ...(traceback ? { traceback } : {}),
  };
}

/** Flat key -> text dictionary for lib i18n (`ai.serial.<id>.title|body|fix.<n>`), one language. */
export function serialErrorDictionary(lang: Lang): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (id: string, x: Texts): void => {
    out[`ai.serial.${id}.title`] = x.title;
    out[`ai.serial.${id}.body`] = x.body;
    x.fixes.forEach((f, i) => (out[`ai.serial.${id}.fix.${i}`] = f));
  };
  for (const r of [...RULES, GARBLED, BOOT_LOOP, RESET_REASON, BACKTRACE]) add(r.id, lang === 'es' ? r.es : r.en);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Optional AI elaboration
// ---------------------------------------------------------------------------------------------

export const EXPLAIN_SCHEMA: JsonSchema = S.obj(
  {
    explanation: S.str({ maxLength: 900, description: 'plain-words explanation of what happened' }),
    likelyCauses: S.arr(S.str({ maxLength: 240 }), { maxItems: 5 }),
    steps: S.arr(S.str({ maxLength: 240 }), { maxItems: 8, description: 'things to try, safest first' }),
    confidence: S.num({ minimum: 0, maximum: 1 }),
  },
  ['explanation', 'likelyCauses', 'steps', 'confidence'],
);

export interface AiExplanation {
  readonly explanation: string;
  readonly likelyCauses: readonly string[];
  readonly steps: readonly string[];
  readonly confidence: number;
  readonly meta: TaskMeta;
}

export interface ExplainResult {
  /** Always present: the local classifier ran first. */
  readonly analysis: SerialAnalysis;
  readonly ai?: AiExplanation;
  /** Set when the AI step failed (offline, quota...). The local analysis is still valid. */
  readonly aiError?: string;
  readonly warnings: readonly string[];
}

const TAIL_CHARS = 6000;

export async function explainSerialError(
  ctx: TaskContext | undefined,
  logTail: string,
  opts: { lang?: Lang; chip?: string; useAi?: boolean } = {},
): Promise<ExplainResult> {
  const lang = opts.lang ?? ctx?.lang ?? 'es';
  const analysis = classifySerialLog(logTail, lang);
  const warnings: string[] = [];
  if (!ctx || opts.useAi === false) return { analysis, warnings };

  const tail = logTail.slice(-TAIL_CHARS);
  const inj = injectionWarning(lang, injectionSuspicions(tail));
  if (inj) warnings.push(inj);
  const env = ctx.newEnv();
  const system = systemPrompt(env, 'Explain an error from the serial monitor of an ESP32 board to a beginner.', [
    'A local rule-based classifier already produced the diagnoses below; use them as context, correct them only if the log clearly shows otherwise, and do not repeat them word for word.',
    'Give practical, safe steps first (cable, power, re-flash) before code changes. Never suggest anything that erases data without saying so.',
  ]);
  const local = analysis.diagnoses.slice(0, 5).map((d) => `- [${d.severity}] ${d.id}: ${d.title}`).join('\n') || '(nothing matched)';
  const user = [opts.chip ? `Chip: ${opts.chip}` : '', analysis.chipHint ? `ROM banner chip: ${analysis.chipHint}` : '', `Local diagnoses:\n${local}`, `Serial log (last part):\n${untrusted(env, 'serial-log', tail)}`].filter(Boolean).join('\n\n');
  try {
    const call = await runStructured<{ explanation: string; likelyCauses: string[]; steps: string[]; confidence: number }>(ctx, { system, user, schema: EXPLAIN_SCHEMA, schemaName: 'serial_explanation', maxTokens: 3000 });
    const v = call.value;
    return { analysis, ai: { explanation: v.explanation, likelyCauses: v.likelyCauses, steps: v.steps, confidence: clamp01(v.confidence), meta: call.meta }, warnings };
  } catch (e) {
    if (isAbortError(e)) throw e;
    if (e instanceof AiError) {
      warnings.push(t(lang, 'La explicación con IA no estuvo disponible; se muestra el análisis local.', 'The AI explanation was not available; the local analysis is shown.'));
      return { analysis, aiError: e.message, warnings };
    }
    throw e;
  }
}
