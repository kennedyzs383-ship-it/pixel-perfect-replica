#!/usr/bin/env python3
"""Caçador local desktop agent. Executes only owner-approved, bounded UI tasks."""
import json
import os
import platform
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

try:
    import pyautogui
    import pyperclip
    import pygetwindow
except ImportError as exc:
    raise SystemExit("Dependências em falta. Executa: python -m pip install -r requirements.txt") from exc

SAFE_KEYS = {"ENTER": "enter", "TAB": "tab", "ESCAPE": "esc", "CTRL+S": ("ctrl", "s"), "CTRL+Z": ("ctrl", "z")}
BASE_URL = os.environ.get("CACADOR_SUPABASE_URL", "").rstrip("/")
AGENT_ID = os.environ.get("CACADOR_DESKTOP_AGENT_ID", "")
AGENT_TOKEN = os.environ.get("CACADOR_DESKTOP_AGENT_TOKEN", "")
POLL_SECONDS = max(2, min(15, int(os.environ.get("CACADOR_DESKTOP_POLL_SECONDS", "4"))))
SCREENSHOT_DIR = Path(os.environ.get("CACADOR_DESKTOP_SCREENSHOT_DIR", str(Path.home() / "Caçador" / "screenshots")))

if platform.system().lower() != "windows":
    raise SystemExit("Esta primeira versão do runner suporta Windows. Não inicia em macOS/Linux.")
if not BASE_URL.startswith("https://") or not AGENT_ID or len(AGENT_TOKEN) < 40:
    raise SystemExit("Configura CACADOR_SUPABASE_URL, CACADOR_DESKTOP_AGENT_ID e CACADOR_DESKTOP_AGENT_TOKEN.")

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.15

def request(payload, stop_on_unauthorized=True):
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        BASE_URL + "/functions/v1/cacador-desktop-agent", data=body,
        headers={"Authorization": "Bearer " + AGENT_TOKEN, "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            if stop_on_unauthorized:
                raise SystemExit("Agente não autorizado/revogado. Termino por segurança.")
            raise RuntimeError("Agente revogado; interrompo a tarefa antes da próxima ação.")
        raise RuntimeError("Servidor do Caçador respondeu HTTP " + str(exc.code)) from exc

def verify_active_application(application_id, title_fragment):
    if not isinstance(title_fragment, str) or not 1 <= len(title_fragment) <= 120:
        raise RuntimeError("Identificação da janela não autorizada.")
    active = pygetwindow.getActiveWindow()
    title = (active.title if active else "").lower()
    if not title or title_fragment.lower() not in title:
        raise RuntimeError("Abre e coloca em primeiro plano a janela de " + application_id + "; janela ativa: " + (title or "desconhecida"))

def execute(task):
    if not isinstance(task, dict):
        raise RuntimeError("Tarefa inválida.")
    app = task.get("applicationId")
    title_fragment = task.get("applicationTitleContains")
    objective = task.get("objective")
    workspace = task.get("workspaceId")
    actions = task.get("actions")
    if not isinstance(app, str) or not re.fullmatch(r"[a-z][a-z0-9-]{1,39}", app) or not isinstance(title_fragment, str) or not 1 <= len(title_fragment) <= 120 or not isinstance(objective, str) or not objective.strip() or len(objective) > 500:
        raise RuntimeError("Aplicação, janela ou objetivo da tarefa inválido.")
    if not isinstance(workspace, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,80}", workspace):
        raise RuntimeError("Workspace inválido.")
    if not isinstance(actions, list) or not 1 <= len(actions) <= 20:
        raise RuntimeError("A tarefa deve conter entre 1 e 20 ações.")
    verify_active_application(app, title_fragment)
    results = []
    for action in actions:
        request({"action": "heartbeat", "agentId": AGENT_ID, "taskId": task["id"]}, stop_on_unauthorized=False)
        if not isinstance(action, dict):
            raise RuntimeError("Ação inválida.")
        verify_active_application(app, title_fragment)
        kind = action.get("type")
        if kind == "observe":
            SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
            path = SCREENSHOT_DIR / ("cacador-" + uuid.uuid4().hex + ".png")
            pyautogui.screenshot().save(str(path))
            results.append({"action": "observe", "screenshotCaptured": True, "screen": list(pyautogui.size())})
        elif kind == "click":
            if "x" not in action or "y" not in action:
                raise RuntimeError("Este runner só executa cliques por coordenadas aprovadas.")
            x, y = action["x"], action["y"]
            width, height = pyautogui.size()
            if type(x) is not int or type(y) is not int or x < 0 or y < 0 or x >= width or y >= height:
                raise RuntimeError("Coordenadas fora dos limites do ecrã.")
            pyautogui.click(x=x, y=y)
            results.append({"action": "click", "x": x, "y": y})
        elif kind == "type":
            text = action.get("text")
            if not isinstance(text, str) or not text or len(text) > 4000:
                raise RuntimeError("Texto inválido ou demasiado longo.")
            previous = pyperclip.paste()
            try:
                pyperclip.copy(text)
                pyautogui.hotkey("ctrl", "v")
            finally:
                pyperclip.copy(previous)
            results.append({"action": "type", "characters": len(text)})
        elif kind == "press":
            key = action.get("key")
            if key not in SAFE_KEYS:
                raise RuntimeError("Tecla não permitida.")
            mapped = SAFE_KEYS[key]
            if isinstance(mapped, tuple):
                pyautogui.hotkey(*mapped)
            else:
                pyautogui.press(mapped)
            results.append({"action": "press", "key": key})
        elif kind == "wait":
            milliseconds = action.get("milliseconds")
            if type(milliseconds) is not int or milliseconds < 0 or milliseconds > 5000:
                raise RuntimeError("Tempo de espera fora dos limites.")
            time.sleep(milliseconds / 1000)
            results.append({"action": "wait", "milliseconds": milliseconds})
        else:
            raise RuntimeError("Ação não suportada.")
    return {"application": app, "actionsCompleted": len(results), "actions": results}

def main():
    print("Caçador Desktop Agent ligado. Ctrl+C para parar. O runner só recebe tarefas aprovadas no painel.")
    while True:
        try:
            response = request({"action": "claim", "agentId": AGENT_ID})
            task = response.get("task")
            if not task:
                time.sleep(POLL_SECONDS)
                continue
            print("Tarefa aprovada recebida:", task.get("objective", "(sem objetivo)"))
            try:
                result = execute(task)
                request({"action": "complete", "agentId": AGENT_ID, "taskId": task["id"], "result": result})
                print("Tarefa concluída.")
            except Exception as exc:
                request({"action": "complete", "agentId": AGENT_ID, "taskId": task["id"], "result": {}, "failureReason": str(exc)[:1000]})
                print("Tarefa falhou:", str(exc))
        except KeyboardInterrupt:
            print("Runner terminado pelo utilizador.")
            return
        except SystemExit:
            raise
        except Exception as exc:
            print("Falha de ligação/execução:", str(exc))
            time.sleep(POLL_SECONDS)

if __name__ == "__main__":
    main()
