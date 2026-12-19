export const GameBootError = () => (
  <div role="alert" style={{ padding: 24 }}>
    <h1>Не удалось загрузить игру</h1>
    <p>Проверьте подключение к интернету и перезагрузите страницу.</p>
    <button type="button" onClick={() => window.location.reload()}>Перезагрузить</button>
  </div>
);