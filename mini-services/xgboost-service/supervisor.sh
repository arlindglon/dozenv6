#!/bin/bash
cd /home/z/my-project/mini-services/xgboost-service
while true; do
    echo "[$(date)] Starting XGBoost service..."
    python3 index.py
    EXIT_CODE=$?
    echo "[$(date)] XGBoost service exited with code $EXIT_CODE, restarting in 2s..."
    sleep 2
done
