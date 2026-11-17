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
      className="absolute right-1 top-1 rounded-full bg-black/70 p-1"
      onClick={async () => {
        try {
          await api.deleteProductImage(d.id!, im.id)
          await onSaved()
        } catch (error) {
          toast.err(error)
        }
      }}
    >
      <Trash2 className="size-3" />
    </button>
  </div>
))}
