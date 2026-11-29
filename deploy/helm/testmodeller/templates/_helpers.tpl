{{- define "tm.name" -}}{{ .Chart.Name }}{{- end }}

{{- define "tm.fullname" -}}
{{- if .Values.fullnameOverride -}}{{ .Values.fullnameOverride | trunc 40 | trimSuffix "-" }}
{{- else if contains .Chart.Name .Release.Name -}}{{ .Release.Name | trunc 40 | trimSuffix "-" }}
{{- else -}}{{ printf "%s-%s" .Release.Name .Chart.Name | trunc 40 | trimSuffix "-" }}
{{- end -}}
{{- end }}

{{- define "tm.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ include "tm.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/* Selector labels of one component: tm.selector (dict "root" . "component" "backend") */}}
{{- define "tm.selector" -}}
app.kubernetes.io/name: {{ include "tm.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{- define "tm.image" -}}
{{- $root := .root -}}
{{- $img := .image -}}
{{- printf "%s/%s:%s" $root.Values.image.registry $img.repository ($img.tag | default $root.Chart.AppVersion) -}}
{{- end }}

{{- define "tm.secretName" -}}
{{ .Values.secrets.existingSecret | default (printf "%s-secrets" (include "tm.fullname" .)) }}
{{- end }}

{{- define "tm.dbHost" -}}{{ printf "%s-postgresql" (include "tm.fullname" .) }}{{- end }}

{{/* Pod scheduling and security knobs shared by all workloads. */}}
{{- define "tm.podCommon" -}}
{{- with .Values.image.pullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
serviceAccountName: {{ include "tm.fullname" . }}
{{- with .Values.podSecurityContext }}
securityContext:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}
