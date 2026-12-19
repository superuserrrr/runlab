# runlab

**Tu historia, kilómetro a kilómetro.**

Escritorio privado y autogestionado para analizar el histórico de running. React, TypeScript y Apache ECharts en la interfaz. FastAPI y SQLite en el servidor. La aplicación se sirve desde un único contenedor y sus recursos se incluyen en la imagen.

[Web de RunLab, demo e instalación](https://superuserrrr.github.io/runlab/)

## Capturas

En **Competiciones**, RunLab agrupa las ediciones de una misma cursa. Puedes buscar por nombre, filtrar por distancia, superficie y año, y exportar el resultado a CSV. Las capturas muestran los datos de demostración incluidos con la aplicación.

![Competiciones agrupadas y filtradas por distancia](docs/capturas/competiciones.png)

<details>
<summary>Ver Comparativas y VO₂ máx.</summary>

![Comparativas anuales con barras de distancia y gráfico de evolución](docs/capturas/comparativas.png)

![Evolución del VO₂ máx. con mediana y media móvil](docs/capturas/vo2-max.png)

</details>

## Garmin Connect

RunLab consulta la [API personal oficial](https://developer.garmin.com/gc-developer-program/personal/personal-api/) con el filtro de actividades `running`. Guarda los campos necesarios para el análisis de carrera. La respuesta original de Garmin se procesa en memoria. La API puede ofrecer campos adicionales en sus respuestas, como métricas de salud, que RunLab descarta.

1. Abre **Configuración → Garmin Connect → Conectar Garmin**.
2. En la página de [claves personales de Garmin Connect](https://connect.garmin.com/app/settings/personalApiToken), inicia sesión, acepta los términos de Garmin y crea una clave con la caducidad que prefieras.
3. Introduce la clave en RunLab y pulsa **Conectar e importar**. La primera sincronización lee las páginas disponibles del histórico. Las siguientes revisan desde la última sincronización menos 14 días. **Revisar histórico** vuelve a comprobar todas las páginas e incorpora actividades antiguas añadidas después.
4. Si necesitas los parciales de una carrera sincronizada, abre su ficha y pulsa **Obtener de Garmin**. RunLab extrae los parciales del archivo original cuando el dispositivo los registró.

**Comprobar conexión** comprueba que la clave sigue activa y que Garmin permite consultar carreras. Muestra la fecha de la última comprobación correcta sin incorporar ninguna actividad. La comunicación entre RunLab y Garmin usa HTTPS.

En **VO₂ máx.** puedes consultar las estimaciones del reloj Garmin asociadas a las actividades de carrera, expresadas en mL·kg⁻¹·min⁻¹. El filtro por superficie aplica a la curva, la mediana y la tendencia del periodo. La pendiente se expresa por 30 días y requiere al menos tres estimaciones con fechas que permitan calcularla. La media móvil de tres estimaciones es opcional y el historial muestra los valores registrados por Garmin. Si ya tenías actividades sincronizadas, usa **Revisar histórico** para recuperar las estimaciones disponibles.

La clave introducida en la aplicación se guarda en el volumen con permisos `0600`. La copia SQLite descargable contiene el historial, las etiquetas y los objetivos. Tras restaurarla puedes volver a conectar Garmin. También puedes administrar la clave mediante `GARMIN_PERSONAL_API_KEY` en `.env`. Si prefieres guardarla en un archivo, añade un montaje de solo lectura a tu propio Compose y define `GARMIN_PERSONAL_API_KEY_FILE` con la ruta del archivo dentro del contenedor. La [documentación Swagger](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/) describe el filtrado, la paginación y la descarga de archivos.

**Configuración → Importar archivos** admite el CSV de Garmin Connect, FIT, TCX y ZIP con esos archivos. Exporta el CSV en kilómetros. La importación reconoce actividades repetidas por identificador Garmin y, cuando falta, por fecha y distancia. Revisa las actividades clasificadas inicialmente por su tipo de carrera. Las etiquetas **Cursa** y **Barefoot** son independientes de la superficie.

El ritmo se calcula con el tiempo registrado en cada fuente. La API personal de Garmin aporta `duration`. FIT usa `total_timer_time` cuando está disponible y `total_elapsed_time` como respaldo. TCX suma el tiempo de las vueltas y CSV usa la columna de tiempo. En los TCX, RunLab agrupa los cambios de altitud con un umbral de 1 m para reducir el efecto de las pequeñas oscilaciones del sensor en el desnivel positivo.

## Inicio con Docker Compose

Se necesita Docker Compose v2. En Mac, OrbStack proporciona el motor Docker. Dockge puede gestionar el mismo directorio como un stack.

```sh
cp .env.example .env
docker compose up -d --build
```

Por defecto, abre [RunLab en el Mac](http://127.0.0.1:3000). Para acceder desde iPhone u otro equipo de confianza, establece `RUNLAB_BIND` en la IP LAN del anfitrión y elige una contraseña solo para RunLab en `RUNLAB_PASSWORD`, dentro de `.env`. Docker Compose exige la contraseña cuando el servicio escucha en la LAN. Accede a `http://IP-DEL-EQUIPO:3000` e introdúcela en la pantalla de entrada. La sesión dura hasta 12 horas y se puede cerrar desde la cabecera. Los clientes existentes pueden seguir usando autenticación básica con el usuario `runlab`.

HTTP local permite el acceso con contraseña, pero la contraseña, la sesión y la clave Garmin viajan sin cifrar entre el navegador y RunLab. Úsalo en una red privada de confianza, sin reenviar el puerto desde el router. Puedes poner un proxy HTTPS local delante de RunLab para cifrar el acceso desde la red. Protege `.env` y mantén ese archivo, la clave Garmin y la base SQLite fuera de GitHub.

Si usas un proxy HTTPS, configura `FORWARDED_ALLOW_IPS` con la dirección IP del proxy tal como la ve el contenedor. Con Docker Compose puedes definirla en `.env`. En Container Manager, añádela al bloque `environment` de RunLab. Configura el proxy para conservar `Host` y establecer sus propios `X-Forwarded-Proto` y `X-Forwarded-For`. Así, Uvicorn usa el esquema HTTPS y la IP del cliente que informa ese proxy de confianza para la cookie y el límite de intentos.

La sincronización es manual por defecto. Configura `RUNLAB_SYNC_MINUTES=360` para repetirla cada seis horas. `RUNLAB_TIMEZONE` determina la fecha actual y convierte al horario local los archivos FIT o TCX que incluyen una fecha con desfase. Garmin Connect aporta directamente la fecha local de las actividades sincronizadas.

## Synology DS224+

El ZIP de actualización incluye una imagen `linux/amd64` para **Container Manager** y la guía `ACTUALIZAR.md`. [Versiones de RunLab](https://github.com/superuserrrr/runlab/releases)

1. Descarga una copia desde **Configuración → Copia de seguridad**.
2. Importa el `.tar` del ZIP desde **Container Manager → Imagen** y selecciona su etiqueta en el campo `image:` del YAML de tu proyecto.
3. Vuelve a desplegar conservando el nombre del proyecto y el volumen `runlab-data`. La versión instalada aparece al pie de **Configuración**.

Para construir la imagen en otro equipo y cargarla en el NAS, usa estos comandos.

```sh
docker buildx build --platform linux/amd64 --load -t runlab:0.2.2 .
docker save runlab:0.2.2 -o runlab-0.2.2-amd64.tar
```

El volumen `runlab-data` conserva la base SQLite y la clave local entre actualizaciones. Para una instalación desde el código fuente, usa el `compose.yml` del repositorio y sigue los pasos de Docker Compose anteriores.

En iPhone, abre RunLab en Safari y elige **Compartir → Añadir a pantalla de inicio**. Si ya tenías un acceso directo, elimínalo y vuelve a añadirlo para actualizar el icono.

## Copias de seguridad

Desde **Configuración → Copia de seguridad** puedes descargar una copia consistente de SQLite con la aplicación en marcha. Guarda la copia en un destino cifrado, como una carpeta compartida cifrada del NAS. El programador de tareas de DSM puede ejecutar periódicamente este comando desde el directorio del proyecto. Sustituye la ruta de destino por tu directorio persistente.

```sh
mkdir -p /volume1/copias/runlab
destino="/volume1/copias/runlab/runlab-$(date +%F).sqlite3"
docker compose exec -T runlab python -m runlab.backup - > "$destino.tmp" && mv "$destino.tmp" "$destino"
```

Para restaurar, conserva primero una copia actual. Con el servicio detenido, restaura el archivo como `/data/runlab.sqlite3` en el volumen y retira los archivos WAL y SHM de la instancia detenida. El contenedor debe poder leer y escribir la base con UID/GID `10001`. Arranca el servicio y comprueba el historial y los objetivos.

## Desarrollo

El desarrollo requiere Python 3.12 o posterior y Node.js 20.19 o 22.12 como mínimo en sus respectivas ramas.

```sh
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=backend .venv/bin/uvicorn runlab.main:app --port 8002 --reload
```

En otra terminal, ejecuta `npm --prefix frontend ci` y `npm --prefix frontend run dev`. Vite sirve RunLab en el puerto 3000 con proxy a FastAPI. Para verificar la compilación, ejecuta `npm --prefix frontend run build`.

Las pruebas de backend se ejecutan con `PYTHONPATH=backend .venv/bin/python -m unittest discover -s backend/tests`. Para probar la interfaz, compila el frontend y ejecuta `npm --prefix frontend run test:ui`. Las pruebas crean su propia base de datos. Utilizan Chromium del sistema cuando está disponible en `/usr/bin/chromium`. Puedes indicar otra ruta en `CHROMIUM_PATH` o instalar el navegador de Playwright desde `frontend/` con `npx playwright-core install chromium`.

El escritorio comienza vacío y ofrece una vista de demostración identificada como **Datos de ejemplo**. Esos datos se generan en memoria y su exportación también queda identificada. La vista previa de desarrollo puede abrir directamente la demostración con `RUNLAB_PREVIEW_DEMO=1`.

El año en curso se compara hasta el mismo día y mes del año de referencia, con ajuste al último día de febrero cuando corresponde. Si falta la semana ISO 53, RunLab indica que compara la semana de lunes a domingo más cercana a la misma fecha. Cuando el periodo más largo supera al corto en más de un 10 %, las tarjetas comparan distancia, carreras y desnivel por semana y muestran también los totales. El ritmo agregado se calcula con el tiempo y la distancia totales.

En **Competiciones** puedes filtrar por los tramos medidos o por distancias estándar con un margen del ±1 %. Así, 9,98 km y 10,02 km aparecen al elegir **10 km**. La tabla, el resumen y el CSV usan la distancia registrada.

Para los récords de actividad completa, ese mismo margen del ±1 % se aplica a las actividades marcadas como competición. En un entrenamiento, la distancia registrada debe alcanzar el objetivo y puede superarlo hasta un 0,5 %. El récord de actividad completa usa el tiempo total registrado. Los parciales de Garmin corresponden a su distancia concreta. Al comparar dos ediciones de una competición, la tolerancia es del 2 % respecto a la edición anterior.
