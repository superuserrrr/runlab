# runlab

**Tu historia, kilómetro a kilómetro.**

Escritorio privado y autogestionado para analizar el histórico de running. React, TypeScript y Apache ECharts en la interfaz. FastAPI y SQLite en el servidor. La aplicación se sirve desde un único contenedor y sus recursos se incluyen en la imagen.

## Garmin Connect

RunLab consulta la [API personal oficial](https://developer.garmin.com/gc-developer-program/personal/personal-api/) con el filtro de actividades `running`. Guarda los campos necesarios para el análisis de carrera. La respuesta original de Garmin se procesa en memoria. La API puede ofrecer campos adicionales en sus respuestas, como métricas de salud, que RunLab descarta.

1. Abre **Configuración → Garmin Connect → Conectar Garmin**.
2. En la página de [claves personales de Garmin Connect](https://connect.garmin.com/app/settings/personalApiToken), inicia sesión, acepta los términos de Garmin y crea una clave con la caducidad que prefieras.
3. Introduce la clave en RunLab y pulsa **Conectar e importar**. La primera sincronización lee las páginas disponibles del histórico. Las siguientes revisan desde la última sincronización menos 14 días. **Revisar histórico** vuelve a comprobar todas las páginas e incorpora actividades antiguas añadidas después.
4. Si necesitas los parciales de una carrera sincronizada, abre su ficha y pulsa **Obtener de Garmin**. RunLab extrae los parciales del archivo original cuando el dispositivo los registró.

**Comprobar conexión** comprueba que la clave sigue activa y que Garmin permite consultar carreras. Muestra la fecha de la última comprobación correcta sin incorporar ninguna actividad. La comunicación entre RunLab y Garmin usa HTTPS.

En **VO₂ máx.** puedes consultar la evolución de las estimaciones que Garmin incluye en las actividades de carrera, expresadas en mL·kg⁻¹·min⁻¹. La gráfica, la media y el cambio del periodo se calculan con las estimaciones disponibles. Si ya tenías actividades sincronizadas, usa **Revisar histórico** para recuperar las estimaciones que Garmin devuelva para esas carreras.

La clave introducida en la aplicación se guarda en el volumen con permisos `0600`. La copia SQLite descargable contiene el historial, las etiquetas y los objetivos. Tras restaurarla puedes volver a conectar Garmin. También puedes administrar la clave mediante `GARMIN_PERSONAL_API_KEY` en `.env` o mediante `GARMIN_PERSONAL_API_KEY_FILE` desde un montaje de solo lectura configurable en Compose. La [documentación Swagger](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/) describe el filtrado, la paginación y la descarga de archivos.

**Configuración → Importar archivos** admite el CSV de Garmin Connect, FIT, TCX y ZIP con esos archivos. Exporta el CSV en kilómetros. La importación reconoce actividades repetidas por identificador Garmin y, cuando falta, por fecha y distancia. Revisa las actividades clasificadas inicialmente por su tipo de carrera. Las etiquetas **Cursa** y **Barefoot** son independientes de la superficie.

## Inicio con Docker Compose

Se necesita Docker Compose v2. En Mac, OrbStack proporciona el motor Docker. Dockge puede gestionar el mismo directorio como un stack.

```sh
cp .env.example .env
docker compose up -d --build
```

Por defecto, abre [RunLab en el Mac](http://127.0.0.1:3000). Para acceder desde iPhone u otro equipo de confianza, establece `RUNLAB_BIND` en la IP LAN del anfitrión y elige una contraseña solo para RunLab en `RUNLAB_PASSWORD`, dentro de `.env`. Docker Compose exige la contraseña cuando el servicio escucha en la LAN. Accede a `http://IP-DEL-EQUIPO:3000` e introdúcela en la pantalla de entrada. La sesión dura hasta 12 horas y se puede cerrar desde la cabecera. Los clientes existentes pueden seguir usando autenticación básica con el usuario `runlab`.

HTTP local permite el acceso con contraseña, pero la contraseña, la sesión y la clave Garmin viajan sin cifrar entre el navegador y RunLab. Úsalo en una red privada de confianza, sin reenviar el puerto desde el router. Puedes poner un proxy HTTPS local delante de RunLab para cifrar el acceso desde la red. Protege `.env` y mantén ese archivo, la clave Garmin y la base SQLite fuera de GitHub.

La sincronización es manual por defecto. Configura `RUNLAB_SYNC_MINUTES=360` para repetirla cada seis horas. `RUNLAB_TIMEZONE` determina la fecha actual y convierte al horario local los archivos FIT o TCX que incluyen una fecha con desfase. Garmin Connect aporta directamente la fecha local de las actividades sincronizadas.

## Synology DS224+

Instala **Container Manager** y copia el proyecto a un directorio dedicado del NAS. Configura `.env` con la IP del Synology y un puerto libre, y crea el proyecto desde `compose.yml`. También puedes construir previamente la imagen para `linux/amd64`, cargarla en el NAS y arrancar Compose con `--no-build`.

```sh
docker buildx build --platform linux/amd64 --load -t runlab:0.1.0 .
docker save runlab:0.1.0 -o runlab-amd64.tar
```

El volumen `runlab-data` conserva la base SQLite y la clave local entre actualizaciones. Para actualizar, conserva el proyecto y su volumen y ejecuta de nuevo `docker compose up -d --build`. Container Manager en el NAS y OrbStack en Mac usan el mismo Compose.

## Copias de seguridad

Desde **Configuración → Copia de seguridad** puedes descargar una copia consistente de SQLite con la aplicación en marcha. El programador de tareas de DSM puede ejecutar periódicamente este comando desde el directorio del proyecto. Sustituye la ruta de destino por un directorio persistente protegido.

```sh
mkdir -p /volume1/copias/runlab
destino="/volume1/copias/runlab/runlab-$(date +%F).sqlite3"
docker compose exec -T runlab python -m runlab.backup - > "$destino.tmp" && mv "$destino.tmp" "$destino"
```

Para restaurar, conserva primero una copia actual. Con el servicio detenido, restaura el archivo como `/data/runlab.sqlite3` en el volumen y retira los archivos WAL y SHM de la instancia detenida. El contenedor debe poder leer y escribir la base con UID/GID `10001`. Arranca el servicio y comprueba el historial y los objetivos.

## Desarrollo

```sh
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=backend .venv/bin/uvicorn runlab.main:app --port 8002 --reload
```

En otra terminal, ejecuta `npm --prefix frontend ci` y `npm --prefix frontend run dev`. Vite sirve RunLab en el puerto 3000 con proxy a FastAPI. Para verificar la compilación, ejecuta `npm --prefix frontend run build`.

El escritorio comienza vacío y ofrece una vista de demostración identificada como **Datos de ejemplo**. Esos datos se generan en memoria y su exportación también queda identificada. La vista previa de desarrollo puede abrir directamente la demostración con `RUNLAB_PREVIEW_DEMO=1`.

La comparación anual acumulada alinea los periodos por día y mes, con ajuste al último día de febrero cuando corresponde. El ritmo agregado se calcula a partir del tiempo y la distancia totales. Los récords emplean parciales rápidos de Garmin o el tiempo completo de una actividad cuya distancia coincide con la marca dentro de un margen del 0,2 %. En competiciones se calcula la variación de tiempo cuando las distancias de las dos ediciones difieren hasta un 2 %.
