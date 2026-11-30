#!/bin/sh
# Início do servidor no AWS Lambda. O Lambda Web Adapter (camada da função) repassa os pedidos
# da URL da função para o gunicorn. Publicação: aws/publicar_lambda.sh
export HOME=/tmp  # o gunicorn grava um arquivo de controle em $HOME; no Lambda só /tmp aceita escrita
export PYTHONPATH="${LAMBDA_TASK_ROOT:-/var/task}:${PYTHONPATH:-}"
# --timeout 0: quem limita o tempo é o Lambda. Entre um pedido e outro o Lambda congela a instância,
# e o gunicorn acharia que o worker travou.
exec python -m gunicorn --bind "127.0.0.1:${PORT:-8080}" --workers 1 --threads 1 --timeout 0 relatorio.servidor:app
