#!/usr/bin/env bash
# Backup notturno dell'Agenda Quotidiana sull'host (NUC): database + cartella upload.
#
# Ogni esecuzione crea DEST/AAAA-MM-GG_HHMM/ con:
#   db.dump      pg_dump in formato custom (si ripristina con pg_restore), verificato dopo la scrittura
#   uploads/     foto, schizzi e chiavi VAPID; i file uguali al backup precedente sono hard link,
#                quindi ogni giorno occupa solo lo spazio delle foto nuove
#   SHA256SUMS   impronta del dump
# Tiene gli ultimi KEEP_DAYS backup più quello del primo del mese per KEEP_MONTHS mesi.
# Con OFFSITE_DIR (es. un disco USB o una cartella montata da un altro computer) copia lì tutto.
#
# Configurazione: variabili d'ambiente o /etc/default/agenda-backup. Va eseguito come root
# (legge gli upload del container e usa l'utente postgres per il dump). Vedi README, "Backup".
set -euo pipefail

[[ -r /etc/default/agenda-backup ]] && source /etc/default/agenda-backup

DB_NAME="${DB_NAME:-agenda}"
PG_PORT="${PG_PORT:-5433}"
PG_HOST="${PG_HOST:-}"            # vuoto = socket locale
PG_USER="${PG_USER:-postgres}"    # ruolo del database con cui fare il dump
PG_AS="${PG_AS-postgres}"        # utente di sistema con cui eseguire pg_dump (vuoto = utente corrente)
PG_BIN="${PG_BIN:-}"              # cartella dei binari, es. /usr/lib/postgresql/18/bin
UPLOADS_DIR="${UPLOADS_DIR:-/srv/agenda/uploads}"
DEST="${DEST:-/srv/agenda/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
KEEP_MONTHS="${KEEP_MONTHS:-12}"
OFFSITE_DIR="${OFFSITE_DIR:-}"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*"; }
die() { log "ERRORE: $*" >&2; exit 1; }

# pg_dump della stessa versione del server: con più versioni installate, quella del cluster 18.
if [[ -z "$PG_BIN" ]]; then
  for v in 18 17 16; do
    [[ -x "/usr/lib/postgresql/$v/bin/pg_dump" ]] && { PG_BIN="/usr/lib/postgresql/$v/bin"; break; }
  done
fi
PG_DUMP="${PG_BIN:+$PG_BIN/}pg_dump"
PG_RESTORE="${PG_BIN:+$PG_BIN/}pg_restore"

as_pg() {
  if [[ -n "$PG_AS" && "$(id -un)" != "$PG_AS" ]]; then
    runuser -u "$PG_AS" -- "$@"
  else
    "$@"
  fi
}

mkdir -p "$DEST"
if command -v flock > /dev/null; then
  exec 9>"$DEST/.lock"
  flock -n 9 || die "un altro backup è in corso"
fi

# Backup completati, dal più vecchio (nome = data e ora).
list_backups() { ls -1 "$DEST" | grep -E '^20[0-9]{2}-[0-9]{2}-[0-9]{2}_[0-9]{4}$' | sort || true; }

[[ -d "$UPLOADS_DIR" ]] || die "cartella upload inesistente: $UPLOADS_DIR"

STAMP="$(date '+%Y-%m-%d_%H%M')"
WORK="$DEST/.in-corso-$STAMP"
FINAL="$DEST/$STAMP"
rm -rf "$WORK"
mkdir -p "$WORK"
trap 'rm -rf "$WORK"' EXIT

log "dump del database $DB_NAME (porta $PG_PORT)"
pg_args=(-p "$PG_PORT" -U "$PG_USER" -d "$DB_NAME" -Fc -Z 6)
[[ -n "$PG_HOST" ]] && pg_args+=(-h "$PG_HOST")
as_pg "$PG_DUMP" "${pg_args[@]}" > "$WORK/db.dump"
# Un dump che pg_restore non sa leggere non è un backup.
"$PG_RESTORE" --list "$WORK/db.dump" > /dev/null || die "dump illeggibile"
tables=$("$PG_RESTORE" --list "$WORK/db.dump" | grep -c ' TABLE DATA ' || true)
[[ "$tables" -gt 0 ]] || die "il dump non contiene dati"
(cd "$WORK" && sha256sum db.dump > SHA256SUMS 2>/dev/null || shasum -a 256 db.dump > SHA256SUMS)

log "copia degli upload"
PREV="$(list_backups | tail -n 1)"
rsync_args=(-a --delete)
[[ -n "$PREV" && -d "$DEST/$PREV/uploads" ]] && rsync_args+=(--link-dest="$DEST/$PREV/uploads")
rsync "${rsync_args[@]}" "$UPLOADS_DIR/" "$WORK/uploads/"

mv "$WORK" "$FINAL"
trap - EXIT
size=$(du -sh "$FINAL/db.dump" | cut -f1)
photos=$(find "$FINAL/uploads" -type f -name '*.jpg' | wc -l | tr -d ' ')
log "backup completato: $FINAL (dump $size, $tables tabelle, $photos immagini)"
printf '%s\n' "$STAMP" > "$DEST/ULTIMO_BACKUP"

# Rotazione: gli ultimi KEEP_DAYS, più il primo backup di ciascuno degli ultimi KEEP_MONTHS mesi.
all="$(list_backups)"
keepers="$(
  {
    printf '%s\n' "$all" | tail -n "$KEEP_DAYS"
    printf '%s\n' "$all" | awk -v k="$KEEP_MONTHS" '
      NF { m = substr($0, 1, 7); if (!(m in first)) { first[m] = $0; order[++n] = m } }
      END { for (i = n - k + 1; i <= n; i++) if (i > 0) print first[order[i]] }'
  } | sort -u
)"
for d in $all; do
  if ! printf '%s\n' "$keepers" | grep -qx "$d"; then
    log "rimuovo il vecchio backup $d"
    rm -rf "${DEST:?}/$d"
  fi
done

if [[ -n "$OFFSITE_DIR" ]]; then
  if [[ -d "$OFFSITE_DIR" ]]; then
    log "copia in $OFFSITE_DIR"
    # -H conserva gli hard link: la copia occupa quanto l'originale.
    rsync -aH --delete --exclude '.lock' --exclude '.in-corso-*' "$DEST/" "$OFFSITE_DIR/"
  else
    die "OFFSITE_DIR non raggiungibile: $OFFSITE_DIR (disco non montato?)"
  fi
fi
