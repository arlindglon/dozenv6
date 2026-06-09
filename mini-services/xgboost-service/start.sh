#!/bin/bash
# ============================================================
#   XGBoost Roulette AI Prediction Service - Linux/Mac Start
#   Starting Python server on port 3030...
# ============================================================

echo "============================================================"
echo "  XGBoost Roulette AI Prediction Service"
echo "  Starting Python server on port 3030..."
echo "============================================================"
echo ""

# Check if Python is available
if command -v python3 &>/dev/null; then
    PYTHON=python3
elif command -v python &>/dev/null; then
    PYTHON=python
else
    echo "ERROR: Python not found! Please install Python 3.8+"
    exit 1
fi

echo "Using: $PYTHON"
$PYTHON --version

# Install dependencies
echo ""
echo "Installing dependencies..."
$PYTHON -m pip install xgboost flask flask-cors numpy scikit-learn --quiet 2>/dev/null

# Start the server
echo ""
echo "Starting XGBoost Server..."
echo ""
echo "============================================================"
echo "  Server URL: http://localhost:3030"
echo "  Add this URL to Settings → Server URL in the app"
echo "============================================================"
echo ""

cd "$(dirname "$0")"
$PYTHON index.py
