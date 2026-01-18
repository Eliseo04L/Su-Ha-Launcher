import customtkinter as ctk
import tkinter as tk
from PIL import Image, ImageTk

ctk.set_appearance_mode("dark")
ctk.set_default_color_theme("blue")

def ventana_launcher():
    ventana = ctk.CTk()
    ventana.geometry("500x500")
    ventana.title("Lanzador de Minecraft")
    ventana.resizable(False, False)
    ventana.mainloop()

def ventana_inicio():
    inicio = tk.Tk()
    inicio.geometry("400x300")
    inicio.title("Bienvenido")
    inicio.resizable(False, False)

    # Imagen de fondo
    fondo_img = Image.open("fondo.png").resize((400, 300))
    fondo = ImageTk.PhotoImage(fondo_img)

    # Fondo con texto encima
    label_fondo = tk.Label(inicio,
                           image=fondo,
                           text="¡Bienvenido al Launcher!",
                           compound="center",
                           font=("Arial", 16),
                           fg="white")
    label_fondo.place(x=0, y=0, relwidth=1, relheight=1)

    # Botón fantasma (texto interactivo)
    boton_comenzar = tk.Label(inicio,
                           text="Emnpezar",
                           color="red",
                           compound="center",
                           font=("Arial", 16),
                           fg="red")
    boton_comenzar.place(relx=0.5, rely=0.7, anchor="center")

    def on_enter(e):
        boton_comenzar.config(fg="#b91010")
    def on_leave(e):
        boton_comenzar.config(fg="red")
    def comenzar(e):
        inicio.destroy()
        ventana_launcher()

    boton_comenzar.bind("<Enter>", on_enter)
    boton_comenzar.bind("<Leave>", on_leave)
    boton_comenzar.bind("<Button-1>", comenzar)

    inicio.mainloop()

ventana_inicio()
