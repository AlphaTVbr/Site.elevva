{current?.images.map((im) => (
  <div key={im.id} className="relative size-20 overflow-hidden rounded-xl">
    <img
      src={im.url}
      className="h-full w-full object-contain"
      alt=""
    />

    <button
      type="button"
      aria-label="Excluir foto do produto"
      title="Excluir foto"
      disabled={busy}
      className="absolute right-1 top-1 rounded-full bg-black/70 p-1 disabled:cursor-not-allowed disabled:opacity-50"
      onClick={async () => {
        if (!d.id) {
          toast.err('Salve o produto antes de excluir fotos.')
          return
        }

        setBusy(true)
        try {
          await api.deleteProductImage(d.id, im.id)
          await onSaved()
        } catch (error) {
          toast.err(error)
        } finally {
          setBusy(false)
        }
      }}
    >
      <Trash2 className="size-3" />
    </button>
  </div>
))}
